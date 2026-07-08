"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { chatApi } from "@/lib/api/chat";
import { createChatRoomsSocket } from "@/lib/chat/stomp";
import type { ChatRoom } from "@/types/chat";

type UnreadCounts = Record<number, number>;

type StoreChatContextValue = {
  rooms: ChatRoom[];
  unreadCounts: UnreadCounts;
  totalUnread: number;
  isLoadingRooms: boolean;
  roomsError: string | null;
  refreshRooms: () => Promise<void>;
  markRoomAsRead: (roomId: number) => void;
};

type StoreChatProviderProps = {
  children: ReactNode;
  storeId: string;
};

const STORAGE_PREFIX = "store-chat-unread:";

const StoreChatContext = createContext<StoreChatContextValue | null>(null);

const parseRoomId = (value: string | null): number | null => {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }

  return Number(value);
};

const toTimeValue = (value: string | null | undefined): number => {
  if (!value) {
    return 0;
  }

  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
};

const getRoomActivityValue = (room: ChatRoom): number =>
  room.lastMessageAt ? toTimeValue(room.lastMessageAt) : room.chatId;

const sortRoomsByActivity = (rooms: ChatRoom[]): ChatRoom[] =>
  [...rooms].sort((left, right) => {
    return getRoomActivityValue(right) - getRoomActivityValue(left);
  });

const readUnreadCounts = (storeId: string): UnreadCounts => {
  if (typeof window === "undefined" || !storeId) {
    return {};
  }

  try {
    const rawValue = localStorage.getItem(`${STORAGE_PREFIX}${storeId}`);
    if (!rawValue) {
      return {};
    }

    const parsed = JSON.parse(rawValue) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return {};
    }

    return Object.entries(parsed).reduce<UnreadCounts>((accumulator, [key, value]) => {
      const chatId = Number(key);
      if (!Number.isInteger(chatId)) {
        return accumulator;
      }

      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        accumulator[chatId] = value;
      }

      return accumulator;
    }, {});
  } catch {
    return {};
  }
};

const syncUnreadCountsWithRooms = (
  unreadCounts: UnreadCounts,
  rooms: ChatRoom[],
): UnreadCounts => {
  const availableRoomIds = new Set(rooms.map((room) => room.chatId));

  return Object.entries(unreadCounts).reduce<UnreadCounts>((accumulator, [key, value]) => {
    const chatId = Number(key);
    if (availableRoomIds.has(chatId) && value > 0) {
      accumulator[chatId] = value;
    }

    return accumulator;
  }, {});
};

export function StoreChatProvider({
  children,
  storeId,
}: StoreChatProviderProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [isLoadingRooms, setIsLoadingRooms] = useState(false);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [unreadCounts, setUnreadCounts] = useState<UnreadCounts>(() =>
    readUnreadCounts(storeId),
  );
  const [authToken] = useState<string | null>(() =>
    typeof window !== "undefined" ? localStorage.getItem("auth_token") : null,
  );

  const activeRoomIdRef = useRef<number | null>(null);
  const roomIds = useMemo(() => rooms.map((room) => room.chatId), [rooms]);
  const requestedRoomId = parseRoomId(searchParams.get("chatId"));
  const activeRoomId =
    pathname.startsWith("/store/chat")
      ? requestedRoomId !== null && roomIds.includes(requestedRoomId)
        ? requestedRoomId
        : roomIds[0] ?? null
      : null;

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  const persistUnreadCounts = useCallback(
    (nextUnreadCounts: UnreadCounts) => {
      if (typeof window === "undefined" || !storeId) {
        return;
      }

      localStorage.setItem(
        `${STORAGE_PREFIX}${storeId}`,
        JSON.stringify(nextUnreadCounts),
      );
    },
    [storeId],
  );

  const updateUnreadCounts = useCallback(
    (updater: (currentUnreadCounts: UnreadCounts) => UnreadCounts) => {
      setUnreadCounts((currentUnreadCounts) => {
        const nextUnreadCounts = updater(currentUnreadCounts);
        persistUnreadCounts(nextUnreadCounts);
        return nextUnreadCounts;
      });
    },
    [persistUnreadCounts],
  );

  const markRoomAsRead = useCallback(
    (roomId: number) => {
      updateUnreadCounts((currentUnreadCounts) => {
        if (!currentUnreadCounts[roomId]) {
          return currentUnreadCounts;
        }

        const nextUnreadCounts = { ...currentUnreadCounts };
        delete nextUnreadCounts[roomId];
        return nextUnreadCounts;
      });
    },
    [updateUnreadCounts],
  );

  const refreshRooms = useCallback(async () => {
    if (!storeId) {
      return;
    }

    setIsLoadingRooms(true);

    const response = await chatApi.getChatRooms(storeId);
    if (!response.success) {
      setRooms([]);
      setRoomsError(response.error?.message ?? "채팅방 목록을 불러오지 못했습니다.");
      setIsLoadingRooms(false);
      return;
    }

    const nextRooms = sortRoomsByActivity(response.data ?? []);
    setRooms(nextRooms);
    setRoomsError(null);
    updateUnreadCounts((currentUnreadCounts) =>
      syncUnreadCountsWithRooms(currentUnreadCounts, nextRooms),
    );
    setIsLoadingRooms(false);
  }, [storeId, updateUnreadCounts]);

  useEffect(() => {
    if (!storeId) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void refreshRooms();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [refreshRooms, storeId]);

  useEffect(() => {
    if (!authToken || !roomIds.length) {
      return;
    }

    const socket = createChatRoomsSocket({
      roomIds,
      token: authToken,
      onMessage: (incomingMessage) => {
        setRooms((currentRooms) => {
          const nextRooms = currentRooms.map((room) =>
            room.chatId === incomingMessage.chatRoomId
              ? {
                  ...room,
                  lastMessage: incomingMessage.content,
                  lastMessageAt: incomingMessage.createTime,
                }
              : room,
          );

          return sortRoomsByActivity(nextRooms);
        });

        if (incomingMessage.chatRoomId === activeRoomIdRef.current) {
          return;
        }

        updateUnreadCounts((currentUnreadCounts) => ({
          ...currentUnreadCounts,
          [incomingMessage.chatRoomId]:
            (currentUnreadCounts[incomingMessage.chatRoomId] ?? 0) + 1,
        }));
      },
    });

    return () => {
      socket.disconnect();
    };
  }, [authToken, roomIds, updateUnreadCounts]);

  const totalUnread = useMemo(() => {
    return Object.values(unreadCounts).reduce((sum, value) => sum + value, 0);
  }, [unreadCounts]);

  const value = useMemo<StoreChatContextValue>(
    () => ({
      rooms,
      unreadCounts,
      totalUnread,
      isLoadingRooms,
      roomsError,
      refreshRooms,
      markRoomAsRead,
    }),
    [
      isLoadingRooms,
      markRoomAsRead,
      refreshRooms,
      rooms,
      roomsError,
      totalUnread,
      unreadCounts,
    ],
  );

  return (
    <StoreChatContext.Provider value={value}>
      {children}
    </StoreChatContext.Provider>
  );
}

export const useStoreChat = (): StoreChatContextValue => {
  const context = useContext(StoreChatContext);
  if (!context) {
    throw new Error("useStoreChat must be used within StoreChatProvider");
  }

  return context;
};
