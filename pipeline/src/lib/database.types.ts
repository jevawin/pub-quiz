export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      categories: {
        Row: {
          created_at: string
          created_by: string
          depth: number
          description: string | null
          hidden_at: string | null
          hidden_reason: 'merged' | 'trimmed' | 'veto' | 'dropped' | null
          id: string
          name: string
          parent_id: string | null
          protected: boolean
          slug: string
        }
        Insert: {
          created_at?: string
          created_by?: string
          depth?: number
          description?: string | null
          hidden_at?: string | null
          hidden_reason?: 'merged' | 'trimmed' | 'veto' | 'dropped' | null
          id?: string
          name: string
          parent_id?: string | null
          protected?: boolean
          slug: string
        }
        Update: {
          created_at?: string
          created_by?: string
          depth?: number
          description?: string | null
          hidden_at?: string | null
          hidden_reason?: 'merged' | 'trimmed' | 'veto' | 'dropped' | null
          id?: string
          name?: string
          parent_id?: string | null
          protected?: boolean
          slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      category_aliases: {
        Row: {
          old_slug: string
          category_id: string
          created_at: string | null
        }
        Insert: {
          old_slug: string
          category_id: string
          created_at?: string | null
        }
        Update: {
          old_slug?: string
          category_id?: string
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "category_aliases_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      category_flags: {
        Row: {
          id: number
          name: string
          norm: string
          category_id: string | null
          note: string | null
          created_at: string
        }
        Insert: {
          id?: number
          name: string
          norm: string
          category_id?: string | null
          note?: string | null
          created_at?: string
        }
        Update: {
          id?: number
          name?: string
          norm?: string
          category_id?: string | null
          note?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "category_flags_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      category_changes: {
        Row: {
          id: number
          run_id: string
          action: 'merge' | 'hide' | 'unhide' | 'create' | 'rehome' | 'flag_duplicate' | 'protect' | 'drop' | 'hide_question' | 'unhide_question' | 'sweep_drop'
          payload: Json
          prior: Json | null
          created_at: string | null
          undone_at: string | null
        }
        Insert: {
          id?: number
          run_id: string
          action: 'merge' | 'hide' | 'unhide' | 'create' | 'rehome' | 'flag_duplicate' | 'protect' | 'drop' | 'hide_question' | 'unhide_question' | 'sweep_drop'
          payload: Json
          prior?: Json | null
          created_at?: string | null
          undone_at?: string | null
        }
        Update: {
          id?: number
          run_id?: string
          action?: 'merge' | 'hide' | 'unhide' | 'create' | 'rehome' | 'flag_duplicate' | 'protect' | 'drop' | 'hide_question' | 'unhide_question' | 'sweep_drop'
          payload?: Json
          prior?: Json | null
          created_at?: string | null
          undone_at?: string | null
        }
        Relationships: []
      }
      admin_requests: {
        Row: {
          id: number
          action: 'merge' | 'drop' | 'unhide' | 'undo' | 'sweep'
          payload: Json
          status: 'queued' | 'running' | 'done' | 'failed'
          result: string | null
          run_id: string | null
          created_at: string | null
          done_at: string | null
        }
        Insert: {
          id?: number
          action: 'merge' | 'drop' | 'unhide' | 'undo' | 'sweep'
          payload: Json
          status?: 'queued' | 'running' | 'done' | 'failed'
          result?: string | null
          run_id?: string | null
          created_at?: string | null
          done_at?: string | null
        }
        Update: {
          id?: number
          action?: 'merge' | 'drop' | 'unhide' | 'undo' | 'sweep'
          payload?: Json
          status?: 'queued' | 'running' | 'done' | 'failed'
          result?: string | null
          run_id?: string | null
          created_at?: string | null
          done_at?: string | null
        }
        Relationships: []
      }
      admin_notes: {
        Row: {
          id: number
          target_type: 'category' | 'question'
          target_id: string
          body: string
          created_at: string | null
        }
        Insert: {
          id?: number
          target_type: 'category' | 'question'
          target_id: string
          body: string
          created_at?: string | null
        }
        Update: {
          id?: number
          target_type?: 'category' | 'question'
          target_id?: string
          body?: string
          created_at?: string | null
        }
        Relationships: []
      }
      question_rules: {
        Row: {
          id: number
          body: string
          example_question_id: string | null
          active: boolean
          created_at: string | null
        }
        Insert: {
          id?: number
          body: string
          example_question_id?: string | null
          active?: boolean
          created_at?: string | null
        }
        Update: {
          id?: number
          body?: string
          example_question_id?: string | null
          active?: boolean
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "question_rules_example_question_id_fkey"
            columns: ["example_question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      sweep_runs: {
        Row: {
          id: number
          rule_id: number
          status: 'judging' | 'noticed' | 'applied' | 'cancelled'
          total: number | null
          judged: number
          proposed: number
          notice_sent_at: string | null
          tg_message_id: number | null
          execute_after: string | null
          created_at: string | null
        }
        Insert: {
          id?: number
          rule_id: number
          status?: 'judging' | 'noticed' | 'applied' | 'cancelled'
          total?: number | null
          judged?: number
          proposed?: number
          notice_sent_at?: string | null
          tg_message_id?: number | null
          execute_after?: string | null
          created_at?: string | null
        }
        Update: {
          id?: number
          rule_id?: number
          status?: 'judging' | 'noticed' | 'applied' | 'cancelled'
          total?: number | null
          judged?: number
          proposed?: number
          notice_sent_at?: string | null
          tg_message_id?: number | null
          execute_after?: string | null
          created_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sweep_runs_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "question_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      sweep_proposals: {
        Row: {
          sweep_id: number
          question_id: string
          verdict: 'keep' | 'drop'
          reason: string | null
          kept_at: string | null
          applied_at: string | null
        }
        Insert: {
          sweep_id: number
          question_id: string
          verdict: 'keep' | 'drop'
          reason?: string | null
          kept_at?: string | null
          applied_at?: string | null
        }
        Update: {
          sweep_id?: number
          question_id?: string
          verdict?: 'keep' | 'drop'
          reason?: string | null
          kept_at?: string | null
          applied_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sweep_proposals_sweep_id_fkey"
            columns: ["sweep_id"]
            isOneToOne: false
            referencedRelation: "sweep_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sweep_proposals_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      pipeline_runs: {
        Row: {
          categories_failed: number | null
          categories_processed: number | null
          completed_at: string | null
          config: Json | null
          error_message: string | null
          estimated_cost_usd: number | null
          id: string
          questions_calibrated: number | null
          questions_enriched: number | null
          questions_failed: number | null
          questions_generated: number | null
          questions_qa_passed: number | null
          questions_qa_rejected: number | null
          questions_qa_rewritten: number | null
          questions_recalibrated: number | null
          questions_rejected: number | null
          questions_verified: number | null
          sources_failed: number | null
          sources_fetched: number | null
          started_at: string
          status: string
          total_input_tokens: number | null
          total_output_tokens: number | null
        }
        Insert: {
          categories_failed?: number | null
          categories_processed?: number | null
          completed_at?: string | null
          config?: Json | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          id?: string
          questions_calibrated?: number | null
          questions_enriched?: number | null
          questions_failed?: number | null
          questions_generated?: number | null
          questions_qa_passed?: number | null
          questions_qa_rejected?: number | null
          questions_qa_rewritten?: number | null
          questions_recalibrated?: number | null
          questions_rejected?: number | null
          questions_verified?: number | null
          sources_failed?: number | null
          sources_fetched?: number | null
          started_at?: string
          status?: string
          total_input_tokens?: number | null
          total_output_tokens?: number | null
        }
        Update: {
          categories_failed?: number | null
          categories_processed?: number | null
          completed_at?: string | null
          config?: Json | null
          error_message?: string | null
          estimated_cost_usd?: number | null
          id?: string
          questions_calibrated?: number | null
          questions_enriched?: number | null
          questions_failed?: number | null
          questions_generated?: number | null
          questions_qa_passed?: number | null
          questions_qa_rejected?: number | null
          questions_qa_rewritten?: number | null
          questions_recalibrated?: number | null
          questions_rejected?: number | null
          questions_verified?: number | null
          sources_failed?: number | null
          sources_fetched?: number | null
          started_at?: string
          status?: string
          total_input_tokens?: number | null
          total_output_tokens?: number | null
        }
        Relationships: []
      }
      questions: {
        Row: {
          correct_answer: string
          created_at: string
          distractors: Json
          explanation: string | null
          fact_check_sources: Json | null
          fact_entities: string[] | null
          fact_key: string | null
          fact_tag_model: string | null
          fact_tagged_at: string | null
          fun_fact: string | null
          id: string
          published_at: string | null
          qa_rewritten: boolean | null
          question_text: string
          source_id: string | null
          status: string
          verification_score: number
        }
        Insert: {
          correct_answer: string
          created_at?: string
          distractors?: Json
          explanation?: string | null
          fact_check_sources?: Json | null
          fact_entities?: string[] | null
          fact_key?: string | null
          fact_tag_model?: string | null
          fact_tagged_at?: string | null
          fun_fact?: string | null
          id?: string
          published_at?: string | null
          qa_rewritten?: boolean | null
          question_text: string
          source_id?: string | null
          status?: string
          verification_score?: number
        }
        Update: {
          correct_answer?: string
          created_at?: string
          distractors?: Json
          explanation?: string | null
          fact_check_sources?: Json | null
          fact_entities?: string[] | null
          fact_key?: string | null
          fact_tag_model?: string | null
          fact_tagged_at?: string | null
          fun_fact?: string | null
          id?: string
          published_at?: string | null
          qa_rewritten?: boolean | null
          question_text?: string
          source_id?: string | null
          status?: string
          verification_score?: number
        }
        Relationships: [
          {
            foreignKeyName: "questions_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["id"]
          },
        ]
      }
      question_categories: {
        Row: {
          question_id: string
          category_id: string
          estimate_score: number
          observed_score: number | null
          observed_n: number
          created_at: string
          updated_at: string
        }
        Insert: {
          question_id: string
          category_id: string
          estimate_score: number
          observed_score?: number | null
          observed_n?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          question_id?: string
          category_id?: string
          estimate_score?: number
          observed_score?: number | null
          observed_n?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_categories_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "question_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      question_plays: {
        Row: {
          id: string
          session_id: string
          question_id: string
          chosen_option: string
          is_correct: boolean
          time_to_answer_ms: number
          feedback_reaction: string | null
          played_at: string
        }
        Insert: {
          id?: string
          session_id: string
          question_id: string
          chosen_option: string
          is_correct: boolean
          time_to_answer_ms: number
          feedback_reaction?: string | null
          played_at?: string
        }
        Update: {
          id?: string
          session_id?: string
          question_id?: string
          chosen_option?: string
          is_correct?: boolean
          time_to_answer_ms?: number
          feedback_reaction?: string | null
          played_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "question_plays_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      sources: {
        Row: {
          category_id: string
          content: string
          content_hash: string
          fetched_at: string
          id: string
          title: string
          url: string
        }
        Insert: {
          category_id: string
          content: string
          content_hash: string
          fetched_at?: string
          id?: string
          title: string
          url: string
        }
        Update: {
          category_id?: string
          content?: string
          content_hash?: string
          fetched_at?: string
          id?: string
          title?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "sources_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      category_visibility: {
        Row: {
          category_id: string | null
          slug: string | null
          depth: number | null
          parent_id: string | null
          distinct_published: number | null
          hidden: boolean | null
          visible: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      admin_hide_question: {
        Args: { p_question: string; p_reason: string; p_run: string }
        Returns: undefined
      }
      admin_unhide_question: {
        Args: { p_question: string; p_run: string }
        Returns: undefined
      }
      counts_by_root_category: {
        Args: Record<string, never>
        Returns: {
          root_slug: string
          difficulty: string
          question_count: number
        }[]
      }
      count_available_questions: {
        Args: {
          p_score_min: number
          p_score_max: number
          p_category_slugs: string[]
          p_exclude_ids: string[]
        }
        Returns: number
      }
      random_published_questions_excluding: {
        Args: {
          p_score_min: number
          p_score_max: number
          p_category_slug: string | null
          p_limit: number
          p_exclude_ids: string[]
        }
        Returns: {
          id: string
          question_text: string
          correct_answer: string
          distractors: Json
          explanation: string | null
          category_id: string
          category_slug: string
          fun_fact: string | null
        }[]
      }
      random_general_knowledge_questions: {
        Args: {
          p_score_min: number
          p_score_max: number
          p_limit: number
        }
        Returns: {
          id: string
          question_text: string
          correct_answer: string
          distractors: Json
          explanation: string | null
          category_id: string
          category_slug: string
        }[]
      }
      random_published_questions: {
        Args: {
          p_score_min: number
          p_score_max: number
          p_category_slug: string | null
          p_limit: number
        }
        Returns: {
          id: string
          question_text: string
          correct_answer: string
          distractors: Json
          explanation: string | null
          category_id: string
          category_slug: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
