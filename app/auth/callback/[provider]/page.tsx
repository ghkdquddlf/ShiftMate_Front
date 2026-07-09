import { Suspense } from "react";
import CallbackClient from "./CallbackClient";

export function generateStaticParams() {
  return [{ provider: "kakao" }, { provider: "google" }];
}

export default function SocialCallbackPage() {
  return (
    <Suspense fallback={null}>
      <CallbackClient />
    </Suspense>
  );
}
