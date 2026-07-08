import { resolveApiBaseUrl } from "@/lib/api/config";
import type { ChatMessage } from "@/types/chat";

export type ChatSocketState = "idle" | "connecting" | "connected" | "error";

type StompFrame = {
  command: string;
  headers: Record<string, string>;
  body: string;
};

type ChatSocketOptions = {
  roomId: number;
  token: string;
  onMessage: (message: ChatMessage) => void;
  onStateChange?: (state: ChatSocketState) => void;
  onError?: (message: string) => void;
};

type ChatRoomsSocketOptions = {
  roomIds: number[];
  token: string;
  onMessage: (message: ChatMessage) => void;
  onStateChange?: (state: ChatSocketState) => void;
  onError?: (message: string) => void;
};

type ChatSocketHandle = {
  disconnect: () => void;
  sendMessage: (content: string) => void;
};

type ChatRoomsSocketHandle = {
  disconnect: () => void;
};

const FRAME_SEPARATOR = "\0";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";

const isChatMessage = (value: unknown): value is ChatMessage => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.messageId === "number" &&
    typeof value.content === "string" &&
    typeof value.sendingId === "number" &&
    typeof value.senderName === "string" &&
    typeof value.chatRoomId === "number" &&
    typeof value.createTime === "string"
  );
};

const toWebSocketUrl = (baseUrl: string): string => {
  const normalized = baseUrl.replace(/\/+$/, "");
  if (normalized.startsWith("https://")) {
    return `${normalized.replace(/^https:\/\//, "wss://")}/ws-stomp`;
  }

  return `${normalized.replace(/^http:\/\//, "ws://")}/ws-stomp`;
};

const escapeHeaderValue = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/:/g, "\\c");

const parseFrame = (rawFrame: string): StompFrame | null => {
  const frame = rawFrame.replace(/^\n+/, "");
  if (!frame.trim()) {
    return null;
  }

  const bodyIndex = frame.indexOf("\n\n");
  const head = bodyIndex === -1 ? frame : frame.slice(0, bodyIndex);
  const body = bodyIndex === -1 ? "" : frame.slice(bodyIndex + 2);
  const [command, ...headerLines] = head.split("\n");

  if (!command) {
    return null;
  }

  const headers: Record<string, string> = {};
  headerLines.forEach((line) => {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) {
      return;
    }

    const key = line.slice(0, separatorIndex);
    const value = line
      .slice(separatorIndex + 1)
      .replace(/\\c/g, ":")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\\\/g, "\\");

    headers[key] = value;
  });

  return {
    command,
    headers,
    body,
  };
};

const createSocketConnection = ({
  roomIds,
  token,
  onMessage,
  onStateChange,
  onError,
}: ChatRoomsSocketOptions) => {
  const socket = new WebSocket(toWebSocketUrl(resolveApiBaseUrl()));
  const normalizedRoomIds = Array.from(new Set(roomIds));
  const subscriptionIds = new Map(
    normalizedRoomIds.map((roomId) => [roomId, `chat-room-${roomId}`]),
  );
  let buffer = "";
  let connected = false;
  let destroyed = false;

  const setState = (state: ChatSocketState) => {
    onStateChange?.(state);
  };

  const sendFrame = (
    command: string,
    headers: Record<string, string> = {},
    body = "",
  ) => {
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    const lines = [
      command,
      ...Object.entries(headers).map(
        ([key, value]) => `${key}:${escapeHeaderValue(value)}`,
      ),
      "",
      body,
    ];

    socket.send(`${lines.join("\n")}${FRAME_SEPARATOR}`);
  };

  const processIncomingFrame = (rawFrame: string) => {
    const frame = parseFrame(rawFrame);
    if (!frame) {
      return;
    }

    if (frame.command === "CONNECTED") {
      connected = true;
      setState("connected");
      normalizedRoomIds.forEach((roomId) => {
        const subscriptionId = subscriptionIds.get(roomId);
        if (!subscriptionId) {
          return;
        }

        sendFrame("SUBSCRIBE", {
          id: subscriptionId,
          destination: `/subscribe/chat/${roomId}`,
        });
      });
      return;
    }

    if (frame.command === "MESSAGE") {
      try {
        const parsed = JSON.parse(frame.body) as unknown;
        if (isChatMessage(parsed)) {
          onMessage(parsed);
        }
      } catch {
        onError?.("메시지 응답을 읽는 중 문제가 발생했습니다.");
      }
      return;
    }

    if (frame.command === "ERROR") {
      const message = frame.headers.message || "실시간 채팅 연결에 실패했습니다.";
      setState("error");
      onError?.(message);
    }
  };

  setState("connecting");

  socket.addEventListener("open", () => {
    sendFrame("CONNECT", {
      Authorization: `Bearer ${token}`,
      "accept-version": "1.2",
      "heart-beat": "10000,10000",
    });
  });

  socket.addEventListener("message", (event) => {
    if (typeof event.data !== "string") {
      return;
    }

    buffer += event.data;
    let separatorIndex = buffer.indexOf(FRAME_SEPARATOR);

    while (separatorIndex !== -1) {
      const frame = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 1);
      processIncomingFrame(frame);
      separatorIndex = buffer.indexOf(FRAME_SEPARATOR);
    }
  });

  socket.addEventListener("error", () => {
    if (destroyed) {
      return;
    }

    setState("error");
    onError?.("실시간 채팅 서버에 연결하지 못했습니다.");
  });

  socket.addEventListener("close", () => {
    if (destroyed) {
      return;
    }

    setState("error");
  });

  const disconnect = () => {
    destroyed = true;

    if (socket.readyState === WebSocket.OPEN) {
      if (connected) {
        subscriptionIds.forEach((subscriptionId) => {
          sendFrame("UNSUBSCRIBE", { id: subscriptionId });
        });
        sendFrame("DISCONNECT");
      }
      socket.close();
      return;
    }

    if (socket.readyState === WebSocket.CONNECTING) {
      socket.close();
    }
  };

  return {
    disconnect,
    sendMessage: (roomId: number, content: string) => {
      if (!connected || socket.readyState !== WebSocket.OPEN) {
        throw new Error("실시간 채팅 연결이 아직 준비되지 않았습니다.");
      }

      sendFrame(
        "SEND",
        {
          destination: `/publish/chat/${roomId}`,
          "content-type": "application/json",
        },
        JSON.stringify({
          roomId,
          content,
        }),
      );
    },
  };
};

export const createChatSocket = ({
  roomId,
  token,
  onMessage,
  onStateChange,
  onError,
}: ChatSocketOptions): ChatSocketHandle => {
  const socket = createSocketConnection({
    roomIds: [roomId],
    token,
    onMessage,
    onStateChange,
    onError,
  });

  return {
    disconnect: socket.disconnect,
    sendMessage: (content: string) => {
      socket.sendMessage(roomId, content);
    },
  };
};

export const createChatRoomsSocket = ({
  roomIds,
  token,
  onMessage,
  onStateChange,
  onError,
}: ChatRoomsSocketOptions): ChatRoomsSocketHandle => {
  const socket = createSocketConnection({
    roomIds,
    token,
    onMessage,
    onStateChange,
    onError,
  });

  return {
    disconnect: socket.disconnect,
  };
};
