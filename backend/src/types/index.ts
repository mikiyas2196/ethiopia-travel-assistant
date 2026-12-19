export interface UserRecord {
  id: number;
  name: string;
  email: string;
  password: string;
  role: string;
  can_view_documents: boolean;
  can_add_documents: boolean;
  can_edit_documents: boolean;
  can_delete_documents: boolean;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: number;
  title: string;
  description: string | null;
  category: string;
  original_filename: string;
  stored_file_path: string;
  file_type: string;
  extracted_content: string | null;
  processing_status: 'pending' | 'processing' | 'completed' | 'failed';
  processing_error: string | null;
  source_name: string | null;
  source_url: string | null;
  file_size: number | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentChunkRecord {
  id: number;
  document_id: number;
  chunk_index: number;
  content: string;
  metadata: Record<string, unknown> | null;
  token_count: number | null;
  created_at: string;
  updated_at: string;
}

export interface EmbeddingRecord {
  id: number;
  chunk_id: number;
  embedding: number[];
  embedding_model: string;
  dimensions: number | null;
  created_at: string;
  updated_at: string;
}

export interface SourceCitation {
  document_id: number;
  title: string;
  category: string;
  source_name: string | null;
  source_url: string | null;
  similarity: number;
}

export interface ChatSessionRecord {
  id: number;
  session_id: string;
  user_id: number | null;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRecord {
  id: number;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: SourceCitation[] | null;
  created_at: string;
  updated_at: string;
}
