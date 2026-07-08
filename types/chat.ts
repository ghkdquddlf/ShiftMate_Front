export type ChatType = "DIRECT" | "GROUP";

export interface ChatParticipantSummary {
  storeMemberId: number;
  userId: number;
  userName: string;
}

export interface ChatRoom {
  chatId: number;
  chatType: ChatType;
  roomName: string;
  lastMessage: string | null;
  lastMessageAt: string | null;
  participantCount: number;
  participants: ChatParticipantSummary[];
}

export interface ChatMessage {
  messageId: number;
  content: string;
  sendingId: number;
  senderName: string;
  chatRoomId: number;
  createTime: string;
}

export interface CreateChatPayload {
  chatType: ChatType;
  roomName?: string;
  participantIds: number[];
}

export interface CreateChatResponse {
  chatId: number;
}
