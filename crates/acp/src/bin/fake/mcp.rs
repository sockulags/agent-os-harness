use super::*;

/// An MCP server over HTTP, as given in `session/new`.
#[derive(Clone)]
pub(super) struct McpServer {
    pub(super) name: String,
    url: String,
    headers: Vec<(String, String)>,
}

impl McpServer {
    pub(super) fn parse(servers: &Value) -> Vec<Self> {
        servers
            .as_array()
            .into_iter()
            .flatten()
            .filter(|server| server["type"] == "http")
            .map(|server| McpServer {
                name: server["name"].as_str().unwrap_or_default().to_owned(),
                url: server["url"].as_str().unwrap_or_default().to_owned(),
                headers: server["headers"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|header| {
                        (
                            header["name"].as_str().unwrap_or_default().to_owned(),
                            header["value"].as_str().unwrap_or_default().to_owned(),
                        )
                    })
                    .collect(),
            })
            .collect()
    }

    /// One JSON-RPC request over a bare HTTP/1.1 POST.
    fn post(&self, body: &Value) -> Result<Value, String> {
        let rest = self.url.strip_prefix("http://").ok_or("not an http url")?;
        let (address, path) = rest.split_once('/').unwrap_or((rest, ""));
        let body = body.to_string();
        let mut request = format!(
            "POST /{path} HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        for (name, value) in &self.headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        request.push_str("\r\n");
        request.push_str(&body);
        let mut stream = std::net::TcpStream::connect(address).map_err(|e| e.to_string())?;
        stream
            .write_all(request.as_bytes())
            .map_err(|e| e.to_string())?;
        let mut response = String::new();
        stream
            .read_to_string(&mut response)
            .map_err(|e| e.to_string())?;
        let (head, body) = response.split_once("\r\n\r\n").unwrap_or((&response, ""));
        if !head.starts_with("HTTP/1.1 2") {
            return Err(head.lines().next().unwrap_or_default().to_owned());
        }
        if body.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(body).map_err(|e| e.to_string())
    }

    pub(super) fn call_tool(&self, tool: &str, arguments: Value) -> Result<String, String> {
        self.post(
            &json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "fake-acp-agent", "version": "1.0.0"},
            }}),
        )?;
        self.post(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))?;
        let reply = self.post(&json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": tool, "arguments": arguments}}))?;
        Ok(reply["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_owned())
    }
}
