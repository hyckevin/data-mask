#!/usr/bin/env python3
"""Sync data-mask local AI models (fast + deep) to Cloudflare R2 (files.aigcto.cc/models/...).

Zero external dependencies (Python 3 stdlib only).
Uses AWS Signature Version 4 (S3-compatible) PUT uploads with public HEAD skip-if-present.
Never prints or persists secrets; supports reading R2 JSON via --r2-json - (stdin) for remote runs.
"""

import argparse
import datetime
import hashlib
import hmac
import json
import os
import pathlib
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_R2_SECRETS = os.environ.get("DATA_MASK_R2_SECRETS", "")
DEFAULT_PUBLIC_URL = "https://files.aigcto.cc"

FAST_REPO = "DrDavidH/firm-redact-uer-cluener2020-int8"
FAST_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "model.int8.onnx"]

DEEP_REPO = "mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC"
DEEP_META_FILES = ["mlc-chat-config.json", "ndarray-cache.json", "tokenizer.json", "tokenizer_config.json"]


def sign_v4_key(secret_key: str, date_stamp: str, region: str, service: str) -> bytes:
    def _hmac(key: bytes, msg: str) -> bytes:
        return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

    k_date = _hmac(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = _hmac(k_date, region)
    k_service = _hmac(k_region, service)
    return _hmac(k_service, "aws4_request")


def r2_put_bytes(
    endpoint: str,
    bucket: str,
    object_key: str,
    access_key: str,
    secret_key: str,
    data: bytes,
    content_type: str,
) -> int:
    parsed = urllib.parse.urlparse(endpoint.rstrip("/"))
    host = parsed.netloc
    canonical_uri = "/" + urllib.parse.quote(f"{bucket}/{object_key.lstrip('/')}", safe="/-_.~")
    now = datetime.datetime.now(datetime.timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    region = "auto"
    service = "s3"
    payload_sha256 = hashlib.sha256(data).hexdigest()
    cache_control = "public, max-age=31536000, immutable"

    canonical_headers = (
        f"cache-control:{cache_control}\n"
        f"content-type:{content_type}\n"
        f"host:{host}\n"
        f"x-amz-content-sha256:{payload_sha256}\n"
        f"x-amz-date:{amz_date}\n"
    )
    signed_headers = "cache-control;content-type;host;x-amz-content-sha256;x-amz-date"
    canonical_request = "\n".join([
        "PUT",
        canonical_uri,
        "",
        canonical_headers,
        signed_headers,
        payload_sha256,
    ])
    credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])
    signing_key = sign_v4_key(secret_key, date_stamp, region, service)
    signature = hmac.new(signing_key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    auth_header = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )

    url = f"{parsed.scheme}://{host}{canonical_uri}"
    req = urllib.request.Request(
        url,
        data=data,
        method="PUT",
        headers={
            "Cache-Control": cache_control,
            "Content-Type": content_type,
            "Content-Length": str(len(data)),
            "x-amz-content-sha256": payload_sha256,
            "x-amz-date": amz_date,
            "Authorization": auth_header,
        },
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        return resp.status


def head_size(url: str) -> int | None:
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            if resp.status == 200:
                cl = resp.headers.get("Content-Length")
                return int(cl) if cl and cl.isdigit() else 0
    except urllib.error.HTTPError:
        return None
    except Exception:
        return None
    return None


def fetch_bytes(url: str, timeout: int = 300) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"GET {url} returned HTTP {resp.status}")
        return resp.read()


def guess_content_type(name: str) -> str:
    if name.endswith(".json"):
        return "application/json"
    return "application/octet-stream"


def plan_items(hf_base: str, tiers: list[str], local_fast_dir: pathlib.Path | None) -> list[dict]:
    items: list[dict] = []
    base = hf_base.rstrip("/")

    if "fast" in tiers:
        for fname in FAST_FILES:
            r2_key = f"models/{FAST_REPO}/resolve/main/{fname}"
            src_url = f"{base}/{FAST_REPO}/resolve/main/{fname}"
            local_path = local_fast_dir / fname if local_fast_dir else None
            expected = local_path.stat().st_size if (local_path and local_path.is_file()) else head_size(src_url)
            items.append({
                "tier": "fast",
                "file": fname,
                "r2_key": r2_key,
                "src_url": src_url,
                "local_path": str(local_path) if (local_path and local_path.is_file()) else None,
                "expected_bytes": expected or 0,
            })

    if "deep" in tiers:
        cache_url = f"{base}/{DEEP_REPO}/resolve/main/ndarray-cache.json"
        cache_bytes = fetch_bytes(cache_url, timeout=60)
        cache_json = json.loads(cache_bytes.decode("utf-8"))
        for fname in DEEP_META_FILES:
            r2_key = f"models/{DEEP_REPO}/resolve/main/{fname}"
            src_url = f"{base}/{DEEP_REPO}/resolve/main/{fname}"
            expected = len(cache_bytes) if fname == "ndarray-cache.json" else (head_size(src_url) or 0)
            items.append({
                "tier": "deep",
                "file": fname,
                "r2_key": r2_key,
                "src_url": src_url,
                "local_path": None,
                "expected_bytes": expected,
            })
        for rec in cache_json.get("records", []):
            shard = rec["dataPath"]
            nbytes = int(rec.get("nbytes") or 0)
            items.append({
                "tier": "deep",
                "file": shard,
                "r2_key": f"models/{DEEP_REPO}/resolve/main/{shard}",
                "src_url": f"{base}/{DEEP_REPO}/resolve/main/{shard}",
                "local_path": None,
                "expected_bytes": nbytes,
            })

    return items


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync data-mask AI models to Cloudflare R2.")
    parser.add_argument("--tiers", default="fast,deep", help="Comma-separated tiers: fast,deep")
    parser.add_argument("--hf-base", default="https://hf-mirror.com", help="Source HF base URL")
    parser.add_argument("--local-fast-dir", default="", help="Optional local dir for fast model files")
    parser.add_argument("--r2-json", default=DEFAULT_R2_SECRETS, help="R2 secrets JSON path (or env DATA_MASK_R2_SECRETS) or '-' for stdin")
    parser.add_argument("--dry-run", action="store_true", help="Inspect and print upload plan without uploading")
    args = parser.parse_args()

    tiers = [t.strip() for t in args.tiers.split(",") if t.strip() in ("fast", "deep")]
    if not tiers:
        print("Error: --tiers must include fast and/or deep", file=sys.stderr)
        return 1

    if args.r2_json == "-":
        r2_cfg = json.loads(sys.stdin.read())
    elif args.r2_json:
        r2_cfg = json.loads(pathlib.Path(args.r2_json).read_text(encoding="utf-8"))
    else:
        print("Error: pass --r2-json <path|-> or set DATA_MASK_R2_SECRETS", file=sys.stderr)
        return 1

    public_url = r2_cfg.get("publicUrl", DEFAULT_PUBLIC_URL).rstrip("/")
    endpoint = r2_cfg["endpoint"]
    bucket = r2_cfg["bucket"]
    access_key = r2_cfg["accessKeyId"]
    secret_key = r2_cfg["secretAccessKey"]

    local_fast_dir = pathlib.Path(args.local_fast_dir) if args.local_fast_dir else None
    items = plan_items(args.hf_base, tiers, local_fast_dir)

    to_upload = []
    already_synced = []
    for item in items:
        pub = f"{public_url}/{item['r2_key']}"
        existing = head_size(pub)
        if existing is not None and (item["expected_bytes"] == 0 or existing == item["expected_bytes"]):
            already_synced.append(item)
        else:
            to_upload.append(item)

    total_bytes = sum(i["expected_bytes"] for i in items)
    upload_bytes = sum(i["expected_bytes"] for i in to_upload)

    summary = {
        "tiers": tiers,
        "hfBase": args.hf_base,
        "publicUrl": public_url,
        "totalFiles": len(items),
        "alreadySynced": len(already_synced),
        "toUpload": len(to_upload),
        "totalMB": round(total_bytes / 1048576, 2),
        "uploadMB": round(upload_bytes / 1048576, 2),
        "fastFiles": sum(1 for i in items if i["tier"] == "fast"),
        "deepFiles": sum(1 for i in items if i["tier"] == "deep"),
    }

    if args.dry_run:
        print(json.dumps({"dryRun": True, **summary}, ensure_ascii=False, indent=2))
        return 0

    print(f"Syncing {len(to_upload)}/{len(items)} files ({summary['uploadMB']} MB) to {public_url}/models/...")
    for idx, item in enumerate(to_upload, 1):
        if item["local_path"]:
            data = pathlib.Path(item["local_path"]).read_bytes()
        else:
            data = fetch_bytes(item["src_url"], timeout=600)
        if item["expected_bytes"] > 0 and len(data) != item["expected_bytes"]:
            raise RuntimeError(
                f"Size mismatch for {item['file']}: got {len(data)}, expected {item['expected_bytes']}"
            )
        status = r2_put_bytes(
            endpoint=endpoint,
            bucket=bucket,
            object_key=item["r2_key"],
            access_key=access_key,
            secret_key=secret_key,
            data=data,
            content_type=guess_content_type(item["file"]),
        )
        print(f"  [{idx}/{len(to_upload)}] {item['r2_key']} ({len(data)/1048576:.2f} MB) -> HTTP {status}", flush=True)

    print(json.dumps({"ok": True, **summary}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
