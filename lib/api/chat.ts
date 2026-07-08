import { apiClient } from "./client";
import type { ApiResponse } from "@/types/api";
import type {
  ChatMessage,
  ChatParticipantSummary,
  ChatRoom,
  CreateChatPayload,
  CreateChatResponse,
  ChatType,
} from "@/types/chat";

type ApiEnvelope<T> = {
  success?: boolean;
  data?: T | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";

const readString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const readNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const extractEnvelopeData = (value: unknown): unknown => {
  if (!isRecord(value) || !("data" in value)) {
    return value;
  }

  return (value as ApiEnvelope<unknown>).data;
};

const isChatType = (value: unknown): value is ChatType =>
  value === "DIRECT" || value === "GROUP";

const isChatParticipantSummary = (
  value: unknown,
): value is ChatParticipantSummary => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    readNumber(value.storeMemberId) !== null &&
    readNumber(value.userId) !== null &&
    readString(value.userName) !== null
  );
};

const isChatRoom = (value: unknown): value is ChatRoom => {
  if (!isRecord(value)) {
    return false;
  }

  if (
    readNumber(value.chatId) === null ||
    !isChatType(value.chatType) ||
    readString(value.roomName) === null ||
    readNumber(value.participantCount) === null
  ) {
    return false;
  }

  if (
    value.lastMessage !== null &&
    value.lastMessage !== undefined &&
    readString(value.lastMessage) === null
  ) {
    return false;
  }

  if (
    value.lastMessageAt !== null &&
    value.lastMessageAt !== undefined &&
    readString(value.lastMessageAt) === null
  ) {
    return false;
  }

  return Array.isArray(value.participants)
    ? value.participants.every(isChatParticipantSummary)
    : false;
};

const isChatMessage = (value: unknown): value is ChatMessage => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    readNumber(value.messageId) !== null &&
    readString(value.content) !== null &&
    readNumber(value.sendingId) !== null &&
    readString(value.senderName) !== null &&
    readNumber(value.chatRoomId) !== null &&
    readString(value.createTime) !== null
  );
};

const isCreateChatResponse = (value: unknown): value is CreateChatResponse => {
  if (!isRecord(value)) {
    return false;
  }

  return readNumber(value.chatId) !== null;
};

const normalizeSuccess = <T>(data: T): ApiResponse<T> => ({
  success: true,
  data,
});

const normalizeFailure = <T>(response: ApiResponse<unknown>): ApiResponse<T> => ({
  success: false,
  error: response.error,
});

export const chatApi = {
  async getChatRooms(storeId: string): Promise<ApiResponse<ChatRoom[]>> {
    const response = await apiClient.get<unknown>(`/stores/${storeId}/chat`);
    if (!response.success) {
      return normalizeFailure<ChatRoom[]>(response);
    }

    const payload = extractEnvelopeData(response.data);
    const rooms = Array.isArray(payload) ? payload.filter(isChatRoom) : [];
    return normalizeSuccess(rooms);
  },

  async getMessages(
    storeId: string,
    chatId: number,
  ): Promise<ApiResponse<ChatMessage[]>> {
    const response = await apiClient.get<unknown>(
      `/stores/${storeId}/chat/${chatId}/messages`,
    );

    if (!response.success) {
      return normalizeFailure<ChatMessage[]>(response);
    }

    const payload = extractEnvelopeData(response.data);
    const messages = Array.isArray(payload) ? payload.filter(isChatMessage) : [];
    return normalizeSuccess(messages);
  },

  async createChat(
    storeId: string,
    payload: CreateChatPayload,
  ): Promise<ApiResponse<CreateChatResponse>> {
    const response = await apiClient.post<unknown>(`/stores/${storeId}/chat`, payload);
    if (!response.success) {
      return normalizeFailure<CreateChatResponse>(response);
    }

    const data = extractEnvelopeData(response.data);
    if (!isCreateChatResponse(data)) {
      return {
        success: false,
        error: {
          code: "INVALID_RESPONSE",
          message: "채팅방 생성 응답을 확인할 수 없습니다.",
        },
      };
    }

    return normalizeSuccess(data);
  },
};
