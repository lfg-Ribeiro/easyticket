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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      event_affiliates: {
        Row: {
          commission_percent: number
          created_at: string
          event_id: string
          id: string
          name: string
          ref_code: string
        }
        ComputedFields: never
        Insert: {
          commission_percent?: number
          created_at?: string
          event_id: string
          id?: string
          name: string
          ref_code: string
        }
        Update: {
          commission_percent?: number
          created_at?: string
          event_id?: string
          id?: string
          name?: string
          ref_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_affiliates_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_meta_secrets: {
        Row: {
          capi_token: string | null
          event_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          capi_token?: string | null
          event_id: string
          updated_at?: string
        }
        Update: {
          capi_token?: string | null
          event_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_meta_secrets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      event_organizers: {
        Row: {
          created_at: string
          event_id: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_organizers_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          category: string
          cover_image_url: string | null
          created_at: string
          deleted_at: string | null
          description: string | null
          event_date: string
          event_end_time: string | null
          event_time: string
          fee_absorbed: boolean
          id: string
          location: string
          meta_pixel_id: string | null
          organizer_id: string
          published: boolean
          show_remaining_tickets: boolean
          slug: string | null
          title: string
          updated_at: string
          venue: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          cover_image_url?: string | null
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          event_date: string
          event_end_time?: string | null
          event_time: string
          fee_absorbed?: boolean
          id?: string
          location: string
          meta_pixel_id?: string | null
          organizer_id: string
          published?: boolean
          show_remaining_tickets?: boolean
          slug?: string | null
          title: string
          updated_at?: string
          venue: string
        }
        Update: {
          category?: string
          cover_image_url?: string | null
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          event_date?: string
          event_end_time?: string | null
          event_time?: string
          fee_absorbed?: boolean
          id?: string
          location?: string
          meta_pixel_id?: string | null
          organizer_id?: string
          published?: boolean
          show_remaining_tickets?: boolean
          slug?: string | null
          title?: string
          updated_at?: string
          venue?: string
        }
        Relationships: []
      }
      order_items: {
        Row: {
          auto_partner_ticket: boolean
          batch_id: string | null
          batch_name: string | null
          combo_id: string | null
          combo_title: string | null
          created_at: string
          event_id: string
          id: string
          item_type: string
          order_id: string
          partner_batch_id: string | null
          partner_event_id: string | null
          partner_instructions: string | null
          partner_sector_name: string | null
          quantity: number
          sector_name: string
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          auto_partner_ticket?: boolean
          batch_id?: string | null
          batch_name?: string | null
          combo_id?: string | null
          combo_title?: string | null
          created_at?: string
          event_id: string
          id?: string
          item_type?: string
          order_id: string
          partner_batch_id?: string | null
          partner_event_id?: string | null
          partner_instructions?: string | null
          partner_sector_name?: string | null
          quantity: number
          sector_name?: string
          unit_price: number
        }
        Update: {
          auto_partner_ticket?: boolean
          batch_id?: string | null
          batch_name?: string | null
          combo_id?: string | null
          combo_title?: string | null
          created_at?: string
          event_id?: string
          id?: string
          item_type?: string
          order_id?: string
          partner_batch_id?: string | null
          partner_event_id?: string | null
          partner_instructions?: string | null
          partner_sector_name?: string | null
          quantity?: number
          sector_name?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "ticket_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_combo_id_fkey"
            columns: ["combo_id"]
            isOneToOne: false
            referencedRelation: "ticket_combos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_partner_batch_id_fkey"
            columns: ["partner_batch_id"]
            isOneToOne: false
            referencedRelation: "ticket_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_partner_event_id_fkey"
            columns: ["partner_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          buyer_cpf: string | null
          buyer_email: string
          buyer_name: string
          buyer_phone: string | null
          client_ip: string | null
          client_user_agent: string | null
          created_at: string
          event_id: string
          id: string
          meta_fbc: string | null
          meta_fbp: string | null
          meta_purchase_sent_at: string | null
          payment_method: string
          payment_status: string
          platform_fee: number
          quantity: number
          referred_by: string | null
          service_fee: number
          subtotal: number
          total_amount: number
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          buyer_cpf?: string | null
          buyer_email: string
          buyer_name: string
          buyer_phone?: string | null
          client_ip?: string | null
          client_user_agent?: string | null
          created_at?: string
          event_id: string
          id?: string
          meta_fbc?: string | null
          meta_fbp?: string | null
          meta_purchase_sent_at?: string | null
          payment_method?: string
          payment_status?: string
          platform_fee?: number
          quantity?: number
          referred_by?: string | null
          service_fee?: number
          subtotal?: number
          total_amount?: number
          transaction_id?: string | null
        }
        Update: {
          buyer_cpf?: string | null
          buyer_email?: string
          buyer_name?: string
          buyer_phone?: string | null
          client_ip?: string | null
          client_user_agent?: string | null
          created_at?: string
          event_id?: string
          id?: string
          meta_fbc?: string | null
          meta_fbp?: string | null
          meta_purchase_sent_at?: string | null
          payment_method?: string
          payment_status?: string
          platform_fee?: number
          quantity?: number
          referred_by?: string | null
          service_fee?: number
          subtotal?: number
          total_amount?: number
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          auth_id: string
          cpf: string | null
          created_at: string
          email: string
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_id: string
          cpf?: string | null
          created_at?: string
          email: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          auth_id?: string
          cpf?: string | null
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      rate_limits: {
        Row: {
          hits: number
          key_hash: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          hits?: number
          key_hash: string
          window_start?: string
        }
        Update: {
          hits?: number
          key_hash?: string
          window_start?: string
        }
        Relationships: []
      }
      ticket_batches: {
        Row: {
          available_quantity: number
          created_at: string
          event_id: string
          id: string
          is_active: boolean
          name: string
          price: number
          sector_name: string
          sort_order: number
          status: string
          total_quantity: number
        }
        ComputedFields: never
        Insert: {
          available_quantity?: number
          created_at?: string
          event_id: string
          id?: string
          is_active?: boolean
          name: string
          price?: number
          sector_name?: string
          sort_order?: number
          status?: string
          total_quantity?: number
        }
        Update: {
          available_quantity?: number
          created_at?: string
          event_id?: string
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          sector_name?: string
          sort_order?: number
          status?: string
          total_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "ticket_batches_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      ticket_combos: {
        Row: {
          auto_generate_partner_ticket: boolean
          available_quantity: number
          created_at: string
          description: string | null
          event_id: string
          id: string
          is_active: boolean
          partner_batch_id: string | null
          partner_event_id: string | null
          partner_instructions: string | null
          price: number
          primary_sector_name: string
          title: string
          total_quantity: number
        }
        ComputedFields: never
        Insert: {
          auto_generate_partner_ticket?: boolean
          available_quantity: number
          created_at?: string
          description?: string | null
          event_id: string
          id?: string
          is_active?: boolean
          partner_batch_id?: string | null
          partner_event_id?: string | null
          partner_instructions?: string | null
          price: number
          primary_sector_name?: string
          title: string
          total_quantity: number
        }
        Update: {
          auto_generate_partner_ticket?: boolean
          available_quantity?: number
          created_at?: string
          description?: string | null
          event_id?: string
          id?: string
          is_active?: boolean
          partner_batch_id?: string | null
          partner_event_id?: string | null
          partner_instructions?: string | null
          price?: number
          primary_sector_name?: string
          title?: string
          total_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "ticket_combos_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ticket_combos_partner_batch_id_fkey"
            columns: ["partner_batch_id"]
            isOneToOne: false
            referencedRelation: "ticket_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ticket_combos_partner_event_id_fkey"
            columns: ["partner_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      tickets: {
        Row: {
          batch_id: string | null
          check_in_status: string
          checked_in_at: string | null
          combo_id: string | null
          combo_title: string | null
          courtesy_type: string | null
          created_at: string
          event_id: string
          guest_cpf: string | null
          guest_email: string | null
          guest_name: string | null
          holder_cpf: string | null
          holder_email: string
          holder_name: string
          id: string
          is_complimentary: boolean
          order_id: string | null
          partner_instructions: string | null
          qr_code: string
          sector_name: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          batch_id?: string | null
          check_in_status?: string
          checked_in_at?: string | null
          combo_id?: string | null
          combo_title?: string | null
          courtesy_type?: string | null
          created_at?: string
          event_id: string
          guest_cpf?: string | null
          guest_email?: string | null
          guest_name?: string | null
          holder_cpf?: string | null
          holder_email: string
          holder_name: string
          id?: string
          is_complimentary?: boolean
          order_id?: string | null
          partner_instructions?: string | null
          qr_code: string
          sector_name?: string
          user_id?: string | null
        }
        Update: {
          batch_id?: string | null
          check_in_status?: string
          checked_in_at?: string | null
          combo_id?: string | null
          combo_title?: string | null
          courtesy_type?: string | null
          created_at?: string
          event_id?: string
          guest_cpf?: string | null
          guest_email?: string | null
          guest_name?: string | null
          holder_cpf?: string | null
          holder_email?: string
          holder_name?: string
          id?: string
          is_complimentary?: boolean
          order_id?: string | null
          partner_instructions?: string | null
          qr_code?: string
          sector_name?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tickets_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "ticket_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_combo_id_fkey"
            columns: ["combo_id"]
            isOneToOne: false
            referencedRelation: "ticket_combos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tickets_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      activate_batch: { Args: { p_batch_id: string }; Returns: Json }
      after_batch_stock_change: {
        Args: { p_batch_id: string }
        Returns: undefined
      }
      attach_order_referral: {
        Args: { p_order_id: string; p_referred_by: string }
        Returns: boolean
      }
      can_issue_courtesy: { Args: { _event_id: string }; Returns: boolean }
      can_manage_event_affiliates: {
        Args: { _event_id: string }
        Returns: boolean
      }
      check_rate_limit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number }
        Returns: boolean
      }
      cleanup_expired_orders: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      consume_batch_tickets: {
        Args: { p_batch_id: string; p_quantity: number }
        Returns: Json
      }
      current_sector_batch_id: {
        Args: { p_event_id: string; p_sector_name: string }
        Returns: string
      }
      generate_ticket_qr: { Args: { p_index?: number }; Returns: string }
      generate_unique_event_slug: {
        Args: { p_id?: string; p_title: string }
        Returns: string
      }
      get_affiliate_name: {
        Args: { p_event_id: string; p_ref_code: string }
        Returns: string
      }
      get_my_ticket_events: {
        Args: Record<PropertyKey, never>
        Returns: {
          category: string
          cover_image_url: string
          deleted_at: string
          description: string
          event_date: string
          event_end_time: string
          event_time: string
          id: string
          location: string
          published: boolean
          slug: string
          title: string
          venue: string
        }[]
      }
      get_sales_by_day: {
        Args: { end_date: string; p_event_ids?: string[]; start_date: string }
        Returns: {
          revenue: number
          sale_date: string
          tickets_sold: number
        }[]
      }
      get_sales_by_hour: {
        Args: { end_date: string; p_event_ids?: string[]; start_date: string }
        Returns: {
          revenue: number
          sale_hour: number
          tickets_sold: number
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      insert_courtesy_tickets: {
        Args: {
          p_event_id: string
          p_guest_cpf: string
          p_guest_email: string
          p_guest_name: string
          p_quantity: number
          p_type: string
        }
        Returns: Json
      }
      is_event_organizer: { Args: { _event_id: string }; Returns: boolean }
      is_event_producer: { Args: { _event_id: string }; Returns: boolean }
      is_order_buyer: { Args: { p_order_id: string }; Returns: boolean }
      is_platform_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_platform_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_valid_cpf: { Args: { p_cpf: string }; Returns: boolean }
      issue_admin_courtesy: {
        Args: {
          p_event_id: string
          p_guest_cpf: string
          p_guest_email: string
          p_guest_name: string
          p_quantity?: number
        }
        Returns: Json
      }
      issue_order_item_tickets: {
        Args: {
          p_holder_cpf: string
          p_holder_email: string
          p_holder_name: string
          p_item_id: string
          p_start_index?: number
          p_user_id: string
        }
        Returns: Json
      }
      issue_organizer_courtesy: {
        Args: {
          p_event_id: string
          p_guest_cpf: string
          p_guest_email: string
          p_guest_name: string
          p_quantity?: number
        }
        Returns: Json
      }
      list_admin_courtesy_events: {
        Args: Record<PropertyKey, never>
        Returns: {
          event_date: string
          id: string
          published: boolean
          title: string
        }[]
      }
      normalize_sector_name: { Args: { p_name: string }; Returns: string }
      platform_owner_emails: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      reissue_order_tickets: {
        Args: { p_order_id: string; p_user_id?: string }
        Returns: Json
      }
      release_order_items: { Args: { p_order_id: string }; Returns: number }
      reserve_order_items: {
        Args: {
          p_holder_cpf?: string
          p_holder_email: string
          p_holder_name: string
          p_items: Json
          p_max_tickets?: number
          p_order_id: string
          p_user_id?: string
        }
        Returns: Json
      }
      resolve_courtesy_holder: {
        Args: { p_cpf: string; p_email: string }
        Returns: string
      }
      slugify_event_title: { Args: { input: string }; Returns: string }
      transfer_ticket: {
        Args: { p_new_cpf: string; p_ticket_id: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "organizer" | "user" | "admin" | "validator"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["organizer", "user", "admin", "validator"],
    },
  },
} as const
