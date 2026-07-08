import type { ReactNode } from "react";
import { Suspense } from "react";
import { StoreChatShell } from "@/components/domain/chat/StoreChatShell";

type StoreLayoutProps = {
  children: ReactNode;
};

export default function StoreLayout({ children }: StoreLayoutProps) {
  return (
    <Suspense fallback={null}>
      <StoreChatShell>{children}</StoreChatShell>
    </Suspense>
  );
}
