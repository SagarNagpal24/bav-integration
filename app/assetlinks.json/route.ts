import { NextResponse } from "next/server";

// Served at /.well-known/assetlinks.json via the rewrite in next.config.mjs.
// Set these env vars (e.g. in Vercel) with the values PWABuilder gives you:
//   ANDROID_PACKAGE_NAME            e.g. com.bav.billing
//   ANDROID_SHA256_CERT_FINGERPRINTS  e.g. AB:CD:...:EF,12:34:...:56
export async function GET() {
  const packageName =
    process.env.ANDROID_PACKAGE_NAME || "com.bav.billing";

  const fingerprints = String(
    process.env.ANDROID_SHA256_CERT_FINGERPRINTS || ""
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const statements = fingerprints.length
    ? [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: packageName,
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]
    : [];

  return NextResponse.json(statements, {
    headers: { "Content-Type": "application/json" },
  });
}
