import { NextResponse } from "next/server";

// Served at /.well-known/assetlinks.json via the rewrite in next.config.mjs.
// These values are public (they are part of the TWA Digital Asset Link).
// They can be overridden with env vars if the signing key ever changes:
//   ANDROID_PACKAGE_NAME
//   ANDROID_SHA256_CERT_FINGERPRINTS  (comma-separated)
const DEFAULT_PACKAGE_NAME = "com.bav.billing";
const DEFAULT_SHA256_CERT_FINGERPRINTS = [
  "13:9E:E8:E8:77:62:B8:AA:97:CF:03:A8:8D:93:80:32:9B:18:13:53:9B:5B:6F:B8:68:46:41:78:59:03:52:94",
];

export async function GET() {
  const packageName =
    process.env.ANDROID_PACKAGE_NAME || DEFAULT_PACKAGE_NAME;

  const envFingerprints = String(
    process.env.ANDROID_SHA256_CERT_FINGERPRINTS || ""
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const fingerprints = envFingerprints.length
    ? envFingerprints
    : DEFAULT_SHA256_CERT_FINGERPRINTS;

  const statements = [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];

  return NextResponse.json(statements, {
    headers: { "Content-Type": "application/json" },
  });
}
