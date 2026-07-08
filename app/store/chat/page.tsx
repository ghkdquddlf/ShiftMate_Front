"use client";

import {
  CompositionEvent,
  FormEvent,
  KeyboardEvent,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MainHeader } from "@/components/layout/MainHeader";
import { useStoreChat } from "@/components/domain/chat/StoreChatProvider";
import { Button } from "@/components/ui/Button";
import { Card, CardBody } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { chatApi } from "@/lib/api/chat";
import { createChatSocket, type ChatSocketState } from "@/lib/chat/stomp";
import { storeApi } from "@/lib/api/stores";
import type {
  ChatMessage,
  ChatRoom,
  ChatType,
  CreateChatPayload,
} from "@/types/chat";

type StoreMemberListResDto = {
  id: number;
  userId: number;
  userName: string;
  userEmail: string;
  role: string;
};

type TokenIdentity = {
  userId: string | null;
  email: string | null;
};

type ApiEnvelope<T> = {
  success?: boolean;
  data?: T | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";

const readString = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const readNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const extractEnvelopeData = (value: unknown): unknown => {
  if (!isRecord(value) || !("data" in value)) {
    return value;
  }

  return (value as ApiEnvelope<unknown>).data;
};

const isStoreMemberListResDto = (
  value: unknown,
): value is StoreMemberListResDto => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    readNumber(value.id) !== null &&
    readNumber(value.userId) !== null &&
    readString(value.userName) !== null &&
    readString(value.userEmail) !== null &&
    readString(value.role) !== null
  );
};

const parseStoreMembers = (rawData: unknown): StoreMemberListResDto[] => {
  const payload = extractEnvelopeData(rawData);
  return Array.isArray(payload) ? payload.filter(isStoreMemberListResDto) : [];
};

const resolveStoreName = (value: unknown, fallback: string): string => {
  const payload = extractEnvelopeData(value);
  if (!isRecord(payload)) {
    return fallback;
  }

  return readString(payload.name) ?? fallback;
};

const decodeJwtPayload = (token: string): Record<string, unknown> | null => {
  const parts = token.split(".");
  if (parts.length < 2) {
    return null;
  }

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const normalized = base64.padEnd(
      base64.length + ((4 - (base64.length % 4)) % 4),
      "=",
    );
    const json = atob(normalized);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const getIdentityFromToken = (token: string): TokenIdentity => {
  const payload = decodeJwtPayload(token);
  if (!payload) {
    return { userId: null, email: null };
  }

  const idKeys = ["userId", "id", "uid", "memberId"];
  for (const key of idKeys) {
    const value = payload[key];
    if (typeof value === "number") {
      return { userId: String(value), email: null };
    }
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      return { userId: value.trim(), email: null };
    }
  }

  const sub = payload.sub;
  if (typeof sub === "string" && /^\d+$/.test(sub.trim())) {
    return { userId: sub.trim(), email: null };
  }

  const emailKeys = ["email", "userEmail", "sub"];
  for (const key of emailKeys) {
    const value = payload[key];
    if (typeof value === "string" && value.includes("@")) {
      return { userId: null, email: value.toLowerCase() };
    }
  }

  return { userId: null, email: null };
};

const parseRoomId = (value: string | null): number | null => {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }

  return Number(value);
};

const getRoleLabel = (role: string): string => {
  const normalizedRole = role.trim().toUpperCase();
  switch (normalizedRole) {
    case "OWNER":
      return "사장";
    case "MANAGER":
      return "매니저";
    case "ADMIN":
      return "관리자";
    default:
      return "직원";
  }
};

const getChatTypeLabel = (chatType: ChatType): string =>
  chatType === "DIRECT" ? "1:1 대화" : "그룹 채팅";

const getConnectionTone = (
  state: ChatSocketState,
): { label: string; className: string } => {
  switch (state) {
    case "connected":
      return {
        label: "실시간 연결됨",
        className:
          "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
      };
    case "connecting":
      return {
        label: "연결 중",
        className:
          "bg-sky-100 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
      };
    case "error":
      return {
        label: "연결 재시도 필요",
        className:
          "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
      };
    default:
      return {
        label: "대기 중",
        className:
          "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
      };
  }
};

const getRoomAvatar = (room: ChatRoom): string =>
  room.roomName.trim().charAt(0).toUpperCase() || "C";

const toTimeValue = (value: string | null | undefined): number => {
  if (!value) {
    return 0;
  }

  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
};

const formatRoomTime = (value: string | null): string => {
  if (!value) {
    return "새 대화";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const now = new Date();
  const isSameDate =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDate) {
    return new Intl.DateTimeFormat("ko-KR", {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  }

  return new Intl.DateTimeFormat("ko-KR", {
    month: "numeric",
    day: "numeric",
  }).format(date);
};

const formatMessageTime = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("ko-KR", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
};

const formatMessageDate = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(date);
};

const isSameCalendarDay = (left: string, right: string): boolean => {
  const leftDate = new Date(left);
  const rightDate = new Date(right);

  if (Number.isNaN(leftDate.getTime()) || Number.isNaN(rightDate.getTime())) {
    return false;
  }

  return (
    leftDate.getFullYear() === rightDate.getFullYear() &&
    leftDate.getMonth() === rightDate.getMonth() &&
    leftDate.getDate() === rightDate.getDate()
  );
};

const upsertMessage = (
  currentMessages: ChatMessage[],
  incomingMessage: ChatMessage,
): ChatMessage[] => {
  const exists = currentMessages.some(
    (message) => message.messageId === incomingMessage.messageId,
  );
  if (exists) {
    return currentMessages;
  }

  return [...currentMessages, incomingMessage].sort(
    (left, right) => toTimeValue(left.createTime) - toTimeValue(right.createTime),
  );
};

export default function StoreChatPage() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const storeId = searchParams.get("storeId") ?? "";
  const chatIdParam = searchParams.get("chatId");
  const fallbackStoreName = storeId ? `매장 ${storeId}` : "우리 매장";
  const {
    rooms,
    unreadCounts,
    totalUnread,
    isLoadingRooms,
    roomsError,
    refreshRooms,
    markRoomAsRead,
  } = useStoreChat();

  const [storeName, setStoreName] = useState(fallbackStoreName);
  const [authToken] = useState<string | null>(() =>
    typeof window !== "undefined" ? localStorage.getItem("auth_token") : null,
  );
  const [members, setMembers] = useState<StoreMemberListResDto[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageInput, setMessageInput] = useState("");
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isCreatingChat, setIsCreatingChat] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [chatType, setChatType] = useState<ChatType>("DIRECT");
  const [newRoomName, setNewRoomName] = useState("");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<number[]>([]);
  const [pageError, setPageError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [socketState, setSocketState] = useState<ChatSocketState>("idle");

  const socketRef = useRef<ReturnType<typeof createChatSocket> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isComposingMessageRef = useRef(false);
  const pendingSendAfterCompositionRef = useRef(false);

  const identity = useMemo(
    () =>
      authToken
        ? getIdentityFromToken(authToken)
        : { userId: null, email: null },
    [authToken],
  );

  const requestedRoomId = parseRoomId(chatIdParam);
  const selectedRoomId =
    requestedRoomId !== null && rooms.some((room) => room.chatId === requestedRoomId)
      ? requestedRoomId
      : rooms[0]?.chatId ?? null;

  const selectedRoom =
    rooms.find((room) => room.chatId === selectedRoomId) ?? null;

  const currentStoreMember = useMemo(() => {
    return (
      members.find((member) => {
        if (identity.userId && String(member.userId) === identity.userId) {
          return true;
        }

        if (identity.email && member.userEmail.toLowerCase() === identity.email) {
          return true;
        }

        return false;
      }) ?? null
    );
  }, [identity.email, identity.userId, members]);

  const availableMembers = useMemo(() => {
    if (!currentStoreMember) {
      return members;
    }

    return members.filter((member) => member.id !== currentStoreMember.id);
  }, [currentStoreMember, members]);

  const effectiveSocketState =
    selectedRoomId !== null && authToken ? socketState : "idle";
  const connectionTone = getConnectionTone(effectiveSocketState);
  const canSendMessage =
    effectiveSocketState === "connected" &&
    !!selectedRoom &&
    messageInput.trim().length > 0;

  const syncRoomQuery = useCallback(
    (roomId: number | null) => {
      if (roomId !== null) {
        markRoomAsRead(roomId);
      }

      const params = new URLSearchParams(searchParams.toString());
      if (roomId === null) {
        params.delete("chatId");
      } else {
        params.set("chatId", String(roomId));
      }

      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    },
    [markRoomAsRead, pathname, router, searchParams],
  );

  useEffect(() => {
    let cancelled = false;

    const loadChatPage = async () => {
      if (!storeId) {
        setPageError("매장 정보가 없어 채팅을 불러올 수 없습니다.");
        setMembers([]);
        setMessages([]);
        setStoreName(fallbackStoreName);
        return;
      }

      setPageError(null);

      const [storeResponse, memberResponse] = await Promise.all([
        storeApi.getStore(storeId),
        storeApi.getStoreMembers(storeId),
      ]);

      if (cancelled) {
        return;
      }

      setStoreName(resolveStoreName(storeResponse.data, fallbackStoreName));
      setMembers(parseStoreMembers(memberResponse.data));
    };

    void loadChatPage();

    return () => {
      cancelled = true;
    };
  }, [fallbackStoreName, storeId]);

  useEffect(() => {
    if (!rooms.length) {
      if (requestedRoomId !== null) {
        syncRoomQuery(null);
      }
      return;
    }

    if (selectedRoomId !== requestedRoomId) {
      syncRoomQuery(selectedRoomId);
    }
  }, [requestedRoomId, rooms, selectedRoomId, syncRoomQuery]);

  useEffect(() => {
    let cancelled = false;

    const loadMessages = async () => {
      if (!storeId || !selectedRoomId) {
        setMessages([]);
        return;
      }

      setIsLoadingMessages(true);
      setMessageError(null);

      const response = await chatApi.getMessages(storeId, selectedRoomId);
      if (cancelled) {
        return;
      }

      if (!response.success) {
        setMessages([]);
        setMessageError(response.error?.message ?? "메시지를 불러오지 못했습니다.");
        setIsLoadingMessages(false);
        return;
      }

      setMessages(
        [...(response.data ?? [])].sort(
          (left, right) => toTimeValue(left.createTime) - toTimeValue(right.createTime),
        ),
      );
      setIsLoadingMessages(false);
    };

    void loadMessages();

    return () => {
      cancelled = true;
    };
  }, [selectedRoomId, storeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    socketRef.current?.disconnect();
    socketRef.current = null;

    if (!selectedRoomId || !authToken) {
      return;
    }

    const socket = createChatSocket({
      roomId: selectedRoomId,
      token: authToken,
      onStateChange: setSocketState,
      onError: (message) => {
        setMessageError(message);
      },
      onMessage: (incomingMessage) => {
        setMessages((currentMessages) =>
          incomingMessage.chatRoomId === selectedRoomId
            ? upsertMessage(currentMessages, incomingMessage)
            : currentMessages,
        );
      },
    });

    socketRef.current = socket;

    return () => {
      socket.disconnect();
    };
  }, [authToken, selectedRoomId]);

  const handleRoomClick = (roomId: number) => {
    setMessageError(null);
    syncRoomQuery(roomId);
  };

  const handleParticipantToggle = (participantId: number) => {
    setSelectedParticipantIds((currentIds) => {
      if (currentIds.includes(participantId)) {
        return currentIds.filter((id) => id !== participantId);
      }

      if (chatType === "DIRECT") {
        return [participantId];
      }

      return [...currentIds, participantId];
    });
  };

  const resetCreateForm = () => {
    setChatType("DIRECT");
    setSelectedParticipantIds([]);
    setNewRoomName("");
    setCreateError(null);
  };

  const openCreateModal = () => {
    resetCreateForm();
    setIsCreateModalOpen(true);
  };

  const closeCreateModal = () => {
    setIsCreateModalOpen(false);
    resetCreateForm();
  };

  const validateCreatePayload = (): CreateChatPayload | null => {
    const uniqueParticipantIds = Array.from(new Set(selectedParticipantIds));

    if (chatType === "DIRECT" && uniqueParticipantIds.length !== 1) {
      setCreateError("1:1 대화는 한 명을 선택해야 시작할 수 있어요.");
      return null;
    }

    if (chatType === "GROUP" && uniqueParticipantIds.length < 2) {
      setCreateError("그룹 채팅은 두 명 이상을 선택해야 만들 수 있어요.");
      return null;
    }

    return {
      chatType,
      roomName: newRoomName.trim() || undefined,
      participantIds: uniqueParticipantIds,
    };
  };

  const handleCreateChat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!storeId) {
      setCreateError("매장 정보가 없어 채팅방을 만들 수 없습니다.");
      return;
    }

    const payload = validateCreatePayload();
    if (!payload) {
      return;
    }

    setIsCreatingChat(true);
    setCreateError(null);

    const response = await chatApi.createChat(storeId, payload);
    if (!response.success || !response.data) {
      setCreateError(response.error?.message ?? "채팅방을 생성하지 못했습니다.");
      setIsCreatingChat(false);
      return;
    }

    await refreshRooms();
    syncRoomQuery(response.data.chatId);
    closeCreateModal();
    setIsCreatingChat(false);
  };

  const submitMessage = (rawMessage: string) => {
    const trimmedMessage = rawMessage.trim();
    if (!trimmedMessage || !selectedRoom) {
      return;
    }

    try {
      socketRef.current?.sendMessage(trimmedMessage);
      setMessageInput("");
      setMessageError(null);
    } catch (error) {
      setMessageError(
        error instanceof Error
          ? error.message
          : "메시지를 보내는 중 문제가 발생했습니다.",
      );
    }
  };

  const handleSendMessage = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    pendingSendAfterCompositionRef.current = false;
    submitMessage(messageInput);
  };

  const handleComposerCompositionStart = () => {
    isComposingMessageRef.current = true;
  };

  const handleComposerCompositionEnd = (
    event: CompositionEvent<HTMLTextAreaElement>,
  ) => {
    isComposingMessageRef.current = false;

    if (!pendingSendAfterCompositionRef.current) {
      return;
    }

    pendingSendAfterCompositionRef.current = false;
    submitMessage(event.currentTarget.value);
  };

  const handleComposerKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    const nativeEvent = event.nativeEvent;
    const isImeComposing =
      isComposingMessageRef.current ||
      nativeEvent.isComposing ||
      nativeEvent.keyCode === 229;

    if (isImeComposing) {
      pendingSendAfterCompositionRef.current = true;
      event.preventDefault();
      return;
    }

    event.preventDefault();
    handleSendMessage();
  };

  const roomDescription = selectedRoom
    ? selectedRoom.chatType === "DIRECT"
      ? "매장 동료와 빠르게 의견을 주고받는 1:1 대화입니다."
      : `${selectedRoom.participantCount}명이 함께 사용하는 그룹 채팅입니다.`
    : "채팅방을 선택하면 실시간 대화를 시작할 수 있습니다.";
  const summaryError = pageError ?? roomsError;

  return (
    <div className="flex h-screen overflow-hidden bg-background-light dark:bg-background-dark">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden md:pl-64">
        <MainHeader />

        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto flex min-h-full w-full max-w-7xl flex-1 flex-col gap-6">
            <Card className="overflow-hidden border-primary/15 bg-gradient-to-br from-sky-50 via-white to-emerald-50 dark:border-slate-800 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
              <CardBody className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
                <div className="space-y-3">
                  <span className="inline-flex items-center rounded-full bg-white/90 px-3 py-1 text-xs font-semibold uppercase tracking-[0.24em] text-primary shadow-sm dark:bg-slate-900/70">
                    Store Chat
                  </span>
                  <div className="space-y-2">
                    <h2 className="text-2xl font-bold text-slate-900 dark:text-white sm:text-3xl">
                      {storeName} 채팅
                    </h2>
                    <p className="max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
                      사이드바에서 바로 들어올 수 있는 매장 채팅 화면입니다.
                      기존 관리 페이지와 어울리는 카드형 레이아웃으로 구성하고,
                      채팅방 목록 조회와 메시지 전송까지 실제 백엔드에 연결했습니다.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="rounded-2xl border border-white/70 bg-white/80 px-4 py-3 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      참여 중인 채팅방
                    </p>
                    <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                      {rooms.length}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-white/70 bg-white/80 px-4 py-3 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      현재 상태
                    </p>
                    <span
                      className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-semibold ${connectionTone.className}`}
                    >
                      {connectionTone.label}
                    </span>
                  </div>

                  <div className="rounded-2xl border border-white/70 bg-white/80 px-4 py-3 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      읽지 않은 메시지
                    </p>
                    <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                      {totalUnread}
                    </p>
                  </div>

                  <Button onClick={openCreateModal}>
                    <span className="material-icons text-lg">add_comment</span>
                    새 대화 시작
                  </Button>
                </div>
              </CardBody>
            </Card>

            {summaryError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                {summaryError}
              </div>
            ) : null}

            <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 xl:grid-cols-[360px_minmax(0,1fr)] xl:overflow-hidden">
              <Card className="flex min-h-[320px] max-h-[38rem] flex-col overflow-hidden xl:h-full xl:min-h-0 xl:max-h-none">
                <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                        채팅방 목록
                      </h3>
                      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                        가장 최근 대화 순서대로 정렬됩니다.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {totalUnread > 0 ? (
                        <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                          unread {totalUnread}
                        </span>
                      ) : null}
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {rooms.length} rooms
                      </span>
                    </div>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto">
                  {isLoadingRooms ? (
                    <div className="space-y-3 p-5">
                      {Array.from({ length: 4 }).map((_, index) => (
                        <div
                          key={index}
                          className="animate-pulse rounded-2xl border border-slate-200 p-4 dark:border-slate-700"
                        >
                          <div className="flex items-center gap-3">
                            <div className="h-12 w-12 rounded-2xl bg-slate-200 dark:bg-slate-800" />
                            <div className="flex-1 space-y-2">
                              <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
                              <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800/80" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : rooms.length ? (
                    <div className="space-y-2 p-3">
                      {rooms.map((room) => {
                        const isActive = room.chatId === selectedRoomId;
                        const unreadCount = unreadCounts[room.chatId] ?? 0;
                        return (
                          <button
                            key={room.chatId}
                            type="button"
                            onClick={() => handleRoomClick(room.chatId)}
                            className={`w-full rounded-2xl border p-4 text-left transition-all ${
                              isActive
                                ? "border-primary/30 bg-primary/5 shadow-sm"
                                : "border-slate-200 bg-white hover:border-primary/20 hover:bg-slate-50 dark:border-slate-700 dark:bg-surface-dark dark:hover:border-primary/20 dark:hover:bg-slate-900"
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-sm font-bold text-primary">
                                {getRoomAvatar(room)}
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                        {room.roomName}
                                      </p>
                                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                                        {getChatTypeLabel(room.chatType)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    {!isActive && unreadCount > 0 ? (
                                      <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                                        {unreadCount > 99 ? "99+" : unreadCount}
                                      </span>
                                    ) : null}
                                    <span className="text-xs text-slate-400 dark:text-slate-500">
                                      {formatRoomTime(room.lastMessageAt)}
                                    </span>
                                  </div>
                                </div>

                                <p className="mt-2 line-clamp-2 text-sm leading-5 text-slate-500 dark:text-slate-400">
                                  {room.lastMessage ?? "아직 메시지가 없어요. 첫 인사를 남겨보세요."}
                                </p>

                                <div className="mt-3 flex items-center justify-between gap-3">
                                  <span className="text-xs text-slate-400 dark:text-slate-500">
                                    참여자 {room.participantCount}명
                                  </span>
                                  {isActive ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
                                      <span className="material-icons text-sm">radio_button_checked</span>
                                      현재 대화
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex h-full min-h-[320px] flex-col items-center justify-center px-6 py-10 text-center">
                      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-primary/10 text-primary">
                        <span className="material-icons text-3xl">forum</span>
                      </div>
                      <h4 className="mt-5 text-lg font-semibold text-slate-900 dark:text-white">
                        아직 참여 중인 채팅방이 없어요
                      </h4>
                      <p className="mt-2 max-w-xs text-sm leading-6 text-slate-500 dark:text-slate-400">
                        직원과 1:1 대화를 시작하거나 그룹 채팅을 만들어 매장 소통을
                        바로 시작해보세요.
                      </p>
                      <Button className="mt-5" onClick={openCreateModal}>
                        <span className="material-icons text-lg">add_comment</span>
                        첫 채팅 만들기
                      </Button>
                    </div>
                  )}
                </div>
              </Card>

              <Card className="flex min-h-[420px] max-h-[72vh] flex-col overflow-hidden xl:h-full xl:min-h-0 xl:max-h-none">
                {selectedRoom ? (
                  <>
                    <div className="border-b border-slate-100 px-5 py-4 dark:border-slate-700">
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate text-xl font-bold text-slate-900 dark:text-white">
                              {selectedRoom.roomName}
                            </h3>
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {getChatTypeLabel(selectedRoom.chatType)}
                            </span>
                          </div>
                          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                            {roomDescription}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${connectionTone.className}`}
                          >
                            {connectionTone.label}
                          </span>
                          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            참여자 {selectedRoom.participantCount}명
                          </span>
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {selectedRoom.participants.map((participant) => {
                          const isMe =
                            currentStoreMember?.id === participant.storeMemberId;

                          return (
                            <span
                              key={participant.storeMemberId}
                              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
                                isMe
                                  ? "bg-primary/10 text-primary"
                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              }`}
                            >
                              {participant.userName}
                              {isMe ? " (나)" : ""}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {messageError ? (
                      <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
                        {messageError}
                      </div>
                    ) : null}

                    <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-4 py-5 dark:bg-slate-950/30 sm:px-6">
                      {isLoadingMessages ? (
                        <div className="space-y-4">
                          {Array.from({ length: 5 }).map((_, index) => (
                            <div
                              key={index}
                              className={`flex ${index % 2 === 0 ? "justify-end" : "justify-start"}`}
                            >
                              <div className="max-w-[70%] animate-pulse rounded-3xl bg-white p-4 shadow-sm dark:bg-slate-900">
                                <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
                                <div className="mt-2 h-3 w-56 rounded bg-slate-100 dark:bg-slate-800/80" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : messages.length ? (
                        <div className="space-y-4">
                          {messages.map((message, index) => {
                            const previousMessage = index > 0 ? messages[index - 1] : null;
                            const showDateDivider =
                              !previousMessage ||
                              !isSameCalendarDay(
                                previousMessage.createTime,
                                message.createTime,
                              );
                            const isMine =
                              currentStoreMember?.id === message.sendingId;

                            return (
                              <div key={message.messageId}>
                                {showDateDivider ? (
                                  <div className="mb-4 flex items-center justify-center">
                                    <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-500 shadow-sm dark:bg-slate-900 dark:text-slate-400">
                                      {formatMessageDate(message.createTime)}
                                    </span>
                                  </div>
                                ) : null}

                                <div
                                  className={`flex ${isMine ? "justify-end" : "justify-start"}`}
                                >
                                  <div
                                    className={`max-w-[85%] rounded-[24px] px-4 py-3 shadow-sm sm:max-w-[70%] ${
                                      isMine
                                        ? "rounded-br-md bg-primary text-white"
                                        : "rounded-bl-md bg-white text-slate-900 dark:bg-slate-900 dark:text-white"
                                    }`}
                                  >
                                    {!isMine ? (
                                      <p className="mb-1 text-xs font-semibold text-primary">
                                        {message.senderName}
                                      </p>
                                    ) : null}
                                    <p className="whitespace-pre-wrap break-words text-sm leading-6">
                                      {message.content}
                                    </p>
                                    <div
                                      className={`mt-2 text-right text-[11px] ${
                                        isMine
                                          ? "text-white/80"
                                          : "text-slate-400 dark:text-slate-500"
                                      }`}
                                    >
                                      {formatMessageTime(message.createTime)}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                          <div ref={messagesEndRef} />
                        </div>
                      ) : (
                        <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center">
                          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-primary/10 text-primary">
                            <span className="material-icons text-3xl">chat_bubble</span>
                          </div>
                          <h4 className="mt-5 text-lg font-semibold text-slate-900 dark:text-white">
                            첫 메시지를 남겨보세요
                          </h4>
                          <p className="mt-2 max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
                            공지, 근무 조율, 간단한 확인 메시지까지 이 공간에서 바로
                            대화를 시작할 수 있어요.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="border-t border-slate-100 bg-white px-4 py-4 dark:border-slate-700 dark:bg-surface-dark sm:px-6">
                      <form
                        className="flex flex-col gap-3"
                        onSubmit={handleSendMessage}
                      >
                        <div className="rounded-3xl border border-slate-200 bg-slate-50 px-4 py-3 focus-within:border-primary focus-within:bg-white dark:border-slate-700 dark:bg-slate-900 dark:focus-within:border-primary dark:focus-within:bg-slate-950">
                          <textarea
                            value={messageInput}
                            onChange={(event) => setMessageInput(event.target.value)}
                            onCompositionStart={handleComposerCompositionStart}
                            onCompositionEnd={handleComposerCompositionEnd}
                            onKeyDown={handleComposerKeyDown}
                            placeholder="메시지를 입력하세요. Enter로 전송하고 Shift+Enter로 줄바꿈할 수 있어요."
                            className="min-h-[80px] w-full resize-none border-none bg-transparent text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
                          />
                        </div>

                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <p className="text-xs text-slate-400 dark:text-slate-500">
                            실시간 연결이 완료되면 바로 메시지가 반영됩니다.
                          </p>
                          <Button type="submit" disabled={!canSendMessage}>
                            <span className="material-icons text-lg">send</span>
                            전송
                          </Button>
                        </div>
                      </form>
                    </div>
                  </>
                ) : (
                  <div className="flex h-full min-h-[600px] flex-col items-center justify-center px-6 text-center">
                    <div className="flex h-20 w-20 items-center justify-center rounded-[28px] bg-primary/10 text-primary">
                      <span className="material-icons text-4xl">mark_chat_unread</span>
                    </div>
                    <h3 className="mt-6 text-2xl font-bold text-slate-900 dark:text-white">
                      대화를 선택해 주세요
                    </h3>
                    <p className="mt-3 max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
                      왼쪽 채팅방 목록에서 대화를 선택하면 메시지 내역을 확인할 수
                      있어요. 아직 대화가 없다면 새 채팅을 시작해보세요.
                    </p>
                    <Button className="mt-6" onClick={openCreateModal}>
                      <span className="material-icons text-lg">add_comment</span>
                      새 대화 시작
                    </Button>
                  </div>
                )}
              </Card>
            </div>
          </div>
        </main>
      </div>

      <Modal
        isOpen={isCreateModalOpen}
        onClose={closeCreateModal}
        title="새 대화 시작"
        size="lg"
      >
        <form className="space-y-6" onSubmit={handleCreateChat}>
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              대화 유형
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(["DIRECT", "GROUP"] as ChatType[]).map((type) => {
                const isActive = chatType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      setChatType(type);
                      setSelectedParticipantIds([]);
                      setCreateError(null);
                    }}
                    className={`rounded-2xl border p-4 text-left transition-all ${
                      isActive
                        ? "border-primary/30 bg-primary/5"
                        : "border-slate-200 hover:border-primary/20 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-primary/20 dark:hover:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="material-icons rounded-2xl bg-primary/10 p-2 text-primary">
                        {type === "DIRECT" ? "person" : "groups"}
                      </span>
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {getChatTypeLabel(type)}
                        </p>
                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                          {type === "DIRECT"
                            ? "한 명과 빠르게 대화를 시작합니다."
                            : "여러 명과 공용 대화방을 만듭니다."}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {chatType === "GROUP" ? (
            <Input
              value={newRoomName}
              onChange={(event) => setNewRoomName(event.target.value)}
              label="채팅방 이름"
              placeholder="예: 오픈 마감 공지방"
            />
          ) : null}

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  참여자 선택
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {chatType === "DIRECT"
                    ? "1:1 대화를 시작할 동료 한 명을 선택하세요."
                    : "그룹 채팅에 초대할 동료를 두 명 이상 선택하세요."}
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {selectedParticipantIds.length}명 선택
              </span>
            </div>

            <div className="grid max-h-[340px] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
              {availableMembers.length ? (
                availableMembers.map((member) => {
                  const isSelected = selectedParticipantIds.includes(member.id);
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => handleParticipantToggle(member.id)}
                      className={`rounded-2xl border p-4 text-left transition-all ${
                        isSelected
                          ? "border-primary/30 bg-primary/5"
                          : "border-slate-200 hover:border-primary/20 hover:bg-slate-50 dark:border-slate-700 dark:hover:border-primary/20 dark:hover:bg-slate-900"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-sm font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {member.userName.charAt(0)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <p className="truncate font-semibold text-slate-900 dark:text-white">
                              {member.userName}
                            </p>
                            <span
                              className={`material-icons text-lg ${
                                isSelected
                                  ? "text-primary"
                                  : "text-slate-300 dark:text-slate-600"
                              }`}
                            >
                              {isSelected ? "check_circle" : "radio_button_unchecked"}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            {member.userEmail}
                          </p>
                          <span className="mt-3 inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {getRoleLabel(member.role)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              ) : (
                <div className="col-span-full rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  함께 일하는 구성원 정보를 불러오지 못했어요.
                </div>
              )}
            </div>
          </div>

          {createError ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
              {createError}
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={closeCreateModal}>
              취소
            </Button>
            <Button type="submit" disabled={isCreatingChat}>
              <span className="material-icons text-lg">add_comment</span>
              {isCreatingChat ? "생성 중..." : "채팅방 만들기"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
