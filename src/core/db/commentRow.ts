// One comment on a block; author, role and times are the server's, filled in once it is sent.
export interface CommentRow {
  id: string;
  noteId: string;
  blockId: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: number;
  /** server time of the last change; 0 until the server has it */
  updatedAt: number;
  deletedAt: number | null;
  /** 0 sent, 1 waiting to send, 2 the server refused it */
  pending: 0 | 1 | 2;
}
