use super::*;

#[test]
fn codex_keeps_a_weekly_primary_and_separate_model_quota() {
    let base = json!({"limitId":"codex","primary":{"windowDurationMins":10080,"usedPercent":12,"resetsAt":1797702724},"credits":{"balance":"4.50"}});
    let data = json!({"rateLimits":base,"rateLimitsByLimitId":{"codex":base,"model":{"primary":{"windowDurationMins":300,"usedPercent":0}}}});
    let u = codex(&data).unwrap();
    assert_eq!(u.windows.len(), 2);
    assert_eq!(u.windows[0].minutes, 10080);
    assert_eq!(u.windows[0].resets_at, Some(1797702724));
    assert_eq!(u.windows[1].scope.as_deref(), Some("model"));
    assert_eq!(u.windows[1].used_percent, Some(0.0));
    assert_eq!(u.credit_balance.as_deref(), Some("4.50"));
    assert!(u.credits_used.is_none() && u.billed.is_none());
}

#[test]
fn claude_preserves_missing_limits_and_ignores_session_estimates() {
    let data = json!({"subscription_type":"pro","session":{"total_cost_usd":42},"rate_limits":{
        "five_hour":{"utilization":6.6,"resets_at":"1970-01-01T01:01:00+01:00"},
        "seven_day":{"utilization":null,"resets_at":null},
        "extra_usage":{"used_credits":425,"currency":"USD","decimal_places":2}
    }});
    let u = claude(&data).unwrap();
    assert_eq!(u.windows[0].minutes, 300);
    assert_eq!(u.windows[0].used_percent, Some(6.6));
    assert_eq!(u.windows[0].resets_at, Some(60));
    assert_eq!(u.windows[1].minutes, 10080);
    assert!(u.windows[1].used_percent.is_none() && u.windows[1].resets_at.is_none());
    assert_eq!(u.extra_spend.unwrap().amount, "4.25");
    assert!(u.billed.is_none() && u.credits_used.is_none());
}

#[test]
fn unknown_and_zero_are_distinct() {
    let u = claude(&json!({"rate_limits":{"extra_usage":{"used_credits":0}}})).unwrap();
    assert_eq!(u.credits_used, Some(0.0));
    assert!(u.windows.is_empty() && u.extra_spend.is_none());
    assert!(codex(&Value::Null).is_none());
    assert!(claude(&json!({})).is_none());
}

#[test]
fn unavailable_or_incomplete_limits_are_not_treated_as_spare_capacity() {
    assert!(
        claude(
            &json!({"rate_limits_available":false,"rate_limits":{"five_hour":{"utilization":0}}})
        )
        .is_none()
    );
    let usage=codex(&json!({"rateLimits":{"primary":{"usedPercent":100},"secondary":{"windowDurationMins":300,"usedPercent":0}}})).unwrap();
    assert!(usage.windows.iter().any(|w| w.used_percent.is_none()));
}
