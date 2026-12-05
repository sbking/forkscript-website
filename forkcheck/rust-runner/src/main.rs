use forkscript::{Limits, Runtime};
use serde::Deserialize;
use std::io;
use std::num::NonZeroU64;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    source: String,
    options: Options,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    timeout_ms: NonZeroU64,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request: Request = serde_json::from_reader(io::stdin().lock())?;
    let outcome = Runtime::make()
        .limits(Limits {
            timeout_ms: Some(request.options.timeout_ms.get()),
            ..Default::default()
        })
        .execute(request.source.as_str());
    match outcome.result {
        Ok(value) => println!(
            "{{\"ok\":true,\"valueTruncated\":{},\"value\":{}}}",
            outcome.truncated,
            value.to_json_string()
        ),
        Err(error) => println!("{}", serde_json::json!({
            "ok": false, "error": { "kind": error.kind.name(), "message": error.message_lossy() }
        })),
    }
    Ok(())
}
