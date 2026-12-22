#[cfg(test)]
mod tests;

mod last;
pub use last::{cached, refresh};

use chrono::{DateTime, Utc};
use harness_contracts::{AccountUsage, UsageAmount, UsageWindow};
use serde_json::{Value, json};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

fn label(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
}

fn percent(value: &Value) -> Option<f64> {
    value.as_f64().filter(|n| (0.0..=100.0).contains(n))
}

fn codex(data: &Value) -> Option<AccountUsage> {
    let base = &data["rateLimits"];
    let mut usage = AccountUsage {
        plan: label(&base["planType"]),
        credit_balance: label(&base["credits"]["balance"])
            .filter(|s| s.parse::<f64>().is_ok_and(f64::is_finite)),
        ..Default::default()
    };
    let mut add = |bucket: &Value, scope: Option<String>| {
        for key in ["primary", "secondary"] {
            let w = &bucket[key];
            let Some(minutes) = w["windowDurationMins"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0)
            else {
                if !w.is_null() {
                    usage.windows.push(UsageWindow {
                        scope: scope.clone(),
                        minutes: 0,
                        used_percent: None,
                        resets_at: None,
                    });
                }
                continue;
            };
            usage.windows.push(UsageWindow {
                scope: scope.clone(),
                minutes,
                used_percent: percent(&w["usedPercent"]),
                resets_at: w["resetsAt"]
                    .as_i64()
                    .filter(|n| DateTime::from_timestamp(*n, 0).is_some()),
            });
        }
    };
    if base.is_object() {
        add(base, None);
    }
    if let Some(buckets) = data["rateLimitsByLimitId"].as_object() {
        for (id, bucket) in buckets {
            if base.is_object() && id == base["limitId"].as_str().unwrap_or("codex") {
                continue;
            }
            add(bucket, Some(id.clone()));
        }
    }
    (base.is_object() || !usage.windows.is_empty()).then_some(usage)
}

fn claude(data: &Value) -> Option<AccountUsage> {
    if data["rate_limits_available"] == false {
        return None;
    }
    let limits = &data["rate_limits"];
    if !limits.is_object() && !data["rate_limits_available"].is_boolean() {
        return None;
    }
    let mut usage = AccountUsage {
        plan: label(&data["subscription_type"]),
        ..Default::default()
    };
    let mut add = |w: &Value, minutes, scope| {
        if w.is_object() {
            usage.windows.push(UsageWindow {
                scope,
                minutes,
                used_percent: percent(&w["utilization"]),
                resets_at: w["resets_at"]
                    .as_str()
                    .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                    .map(|t| t.timestamp()),
            });
        }
    };
    for (key, minutes, scope) in [
        ("five_hour", 300, None),
        ("seven_day", 10080, None),
        ("seven_day_opus", 10080, Some("Opus")),
        ("seven_day_sonnet", 10080, Some("Sonnet")),
        ("seven_day_oauth_apps", 10080, Some("OAuth apps")),
    ] {
        add(&limits[key], minutes, scope.map(str::to_owned));
    }
    if let Some(models) = limits["model_scoped"].as_array() {
        for model in models {
            if let Some(name) = label(&model["display_name"]) {
                add(model, 10080, Some(name));
            }
        }
    }
    let extra = &limits["extra_usage"];
    if let Some(value) = extra["used_credits"].as_f64().filter(|n| *n >= 0.0) {
        if extra["currency"].is_null() {
            usage.credits_used = Some(value);
        } else if let (Some(currency), Some(places)) = (
            label(&extra["currency"]),
            extra["decimal_places"].as_u64().filter(|p| *p <= 9),
        ) {
            usage.extra_spend = Some(UsageAmount {
                currency,
                amount: format!("{:.*}", places as usize, value / 10_f64.powi(places as i32)),
            });
        }
    }
    Some(usage)
}

/// Reads the account usage and keeps the result for the Providers page.
pub async fn read(provider: &harness_contracts::ProviderDefinition) -> Option<AccountUsage> {
    let usage = fetch(provider).await;
    last::keep(&provider.id, usage.as_ref());
    usage
}

async fn fetch(provider: &harness_contracts::ProviderDefinition) -> Option<AccountUsage> {
    let is_claude = provider.id == "claude";
    let mut command = match provider.id.as_str() {
        "claude" => Command::new("claude"),
        "codex" => Command::new("codex"),
        _ => return None,
    };
    let (init, query) = if is_claude {
        command.args([
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--no-session-persistence",
            "--strict-mcp-config",
            "--setting-sources",
            "user",
        ]);
        (
            json!({"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}),
            json!({"type":"control_request","request_id":"2","request":{"subtype":"get_usage","skip_behaviors":true}}),
        )
    } else {
        command.arg("app-server");
        (
            json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"harness","version":harness_contracts::VERSION}}}),
            json!({"id":2,"method":"account/rateLimits/read"}),
        )
    };
    let mut child = crate::no_window_async(&mut command)
        .envs(&provider.env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let mut lines = BufReader::new(child.stdout.take()?).lines();
    input.write_all(format!("{init}\n").as_bytes()).await.ok()?;
    let mut initialized = false;
    while let Some(line) = lines.next_line().await.ok()? {
        let msg: Value = serde_json::from_str(&line).ok()?;
        let (id, result) = if is_claude {
            let response = &msg["response"];
            if msg["type"] != "control_response" {
                continue;
            }
            if response["subtype"] != "success" {
                return None;
            }
            (
                response["request_id"].as_str()?.parse::<u64>().ok()?,
                &response["response"],
            )
        } else {
            if !msg["error"].is_null() {
                return None;
            }
            (msg["id"].as_u64().unwrap_or_default(), &msg["result"])
        };
        if id == 1 && !initialized {
            if !is_claude {
                input
                    .write_all(b"{\"method\":\"initialized\"}\n")
                    .await
                    .ok()?;
            }
            input
                .write_all(format!("{query}\n").as_bytes())
                .await
                .ok()?;
            initialized = true;
        } else if id == 2 && initialized {
            let mut usage = if is_claude {
                claude(result)
            } else {
                codex(result)
            }?;
            usage.checked_at = Utc::now().timestamp();
            return Some(usage);
        }
    }
    None
}
