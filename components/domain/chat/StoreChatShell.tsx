"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { StoreSidebar } from "@/components/domain/StoreSidebar";
import { StoreChatProvider } from "@/components/domain/chat/StoreChatProvider";

type StoreChatShellProps = {
  children: ReactNode;
};

export function StoreChatShell({ children }: StoreChatShellProps) {
  const searchParams = useSearchParams();
  const storeId = searchParams.get("storeId") ?? "";

  return (
    <StoreChatProvider key={storeId || "no-store"} storeId={storeId}>
      <StoreSidebar />
      {children}
    </StoreChatProvider>
  );
}
