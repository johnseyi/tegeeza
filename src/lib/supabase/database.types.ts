export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      building_activations: {
        Row: {
          acceptance_ticket_id: string | null;
          accepted_at: string;
          accepted_by: string;
          building_id: string;
          checklist: NonNullable<Json>;
          fingerprint: string;
          id: string;
          organization_id: string;
          withdrawn_at: string | null;
          withdrawn_by: string | null;
          withdrawn_reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          acceptance_ticket_id?: string | null;
          accepted_at?: string;
          accepted_by: string;
          building_id: string;
          checklist: NonNullable<Json>;
          fingerprint: string;
          id?: string;
          organization_id: string;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
          withdrawn_reason?: string | null;
        };
        Update: {
          acceptance_ticket_id?: string | null;
          accepted_at?: string;
          accepted_by?: string;
          building_id?: string;
          checklist?: NonNullable<Json>;
          fingerprint?: string;
          id?: string;
          organization_id?: string;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
          withdrawn_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "building_activations_building_same_org";
            columns: ["organization_id", "building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "building_activations_ticket_same_building";
            columns: ["organization_id", "building_id", "acceptance_ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
          {
            foreignKeyName: "building_activations_ticket_same_building";
            columns: ["organization_id", "building_id", "acceptance_ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
        ];
      };
      building_assignments: {
        Row: {
          building_id: string;
          created_at: string;
          created_by: string | null;
          membership_id: string;
          organization_id: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          created_by?: string | null;
          membership_id: string;
          organization_id: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          created_by?: string | null;
          membership_id?: string;
          organization_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "building_assignments_building_same_org";
            columns: ["organization_id", "building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "building_assignments_membership_same_org";
            columns: ["organization_id", "membership_id"];
            isOneToOne: false;
            referencedRelation: "organization_memberships";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      buildings: {
        Row: {
          address: string | null;
          created_at: string;
          emergency_message: string | null;
          emergency_phone: string | null;
          emergency_updated_at: string | null;
          emergency_updated_by: string | null;
          id: string;
          name: string;
          organization_id: string;
          timezone: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          created_at?: string;
          emergency_message?: string | null;
          emergency_phone?: string | null;
          emergency_updated_at?: string | null;
          emergency_updated_by?: string | null;
          id?: string;
          name: string;
          organization_id: string;
          timezone?: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          created_at?: string;
          emergency_message?: string | null;
          emergency_phone?: string | null;
          emergency_updated_at?: string | null;
          emergency_updated_by?: string | null;
          id?: string;
          name?: string;
          organization_id?: string;
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "buildings_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      floors: {
        Row: {
          building_id: string;
          created_at: string;
          id: string;
          label: string;
          organization_id: string;
          sort_order: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          id?: string;
          label: string;
          organization_id: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          id?: string;
          label?: string;
          organization_id?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "floors_building_same_org";
            columns: ["organization_id", "building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      incident_events: {
        Row: {
          actor_user_id: string | null;
          created_at: string;
          data: NonNullable<Json>;
          event_type: string;
          id: number;
          idempotency_key: string | null;
          incident_id: string;
          organization_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_user_id?: string | null;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type: string;
          id?: never;
          idempotency_key?: string | null;
          incident_id: string;
          organization_id: string;
        };
        Update: {
          actor_user_id?: string | null;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type?: string;
          id?: never;
          idempotency_key?: string | null;
          incident_id?: string;
          organization_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "incident_events_incident_same_org";
            columns: ["organization_id", "incident_id"];
            isOneToOne: false;
            referencedRelation: "incidents";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      incident_tickets: {
        Row: {
          id: string;
          incident_id: string;
          linked_at: string;
          linked_by: string | null;
          organization_id: string;
          ticket_id: string;
          unlink_reason: string | null;
          unlinked_at: string | null;
          unlinked_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          incident_id: string;
          linked_at?: string;
          linked_by?: string | null;
          organization_id: string;
          ticket_id: string;
          unlink_reason?: string | null;
          unlinked_at?: string | null;
          unlinked_by?: string | null;
        };
        Update: {
          id?: string;
          incident_id?: string;
          linked_at?: string;
          linked_by?: string | null;
          organization_id?: string;
          ticket_id?: string;
          unlink_reason?: string | null;
          unlinked_at?: string | null;
          unlinked_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "incident_tickets_incident_same_org";
            columns: ["organization_id", "incident_id"];
            isOneToOne: false;
            referencedRelation: "incidents";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "incident_tickets_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "incident_tickets_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      incidents: {
        Row: {
          building_id: string;
          closed_at: string | null;
          created_at: string;
          created_by: string | null;
          description: string | null;
          id: string;
          organization_id: string;
          owner_personnel_id: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          status: Database["public"]["Enums"]["incident_status"];
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          organization_id: string;
          owner_personnel_id?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          status?: Database["public"]["Enums"]["incident_status"];
          title: string;
          updated_at?: string;
        };
        Update: {
          building_id?: string;
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          organization_id?: string;
          owner_personnel_id?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          status?: Database["public"]["Enums"]["incident_status"];
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "incidents_building_same_org";
            columns: ["organization_id", "building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "incidents_owner_same_org";
            columns: ["organization_id", "owner_personnel_id"];
            isOneToOne: false;
            referencedRelation: "maintenance_personnel";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      issue_categories: {
        Row: {
          created_at: string;
          id: string;
          is_active: boolean;
          key: string;
          label: string;
          organization_id: string;
          sort_order: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          key: string;
          label: string;
          organization_id: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          key?: string;
          label?: string;
          organization_id?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "issue_categories_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      location_code_events: {
        Row: {
          actor_user_id: string | null;
          building_id: string;
          created_at: string;
          data: NonNullable<Json>;
          event_type: string;
          id: number;
          location_token_id: string;
          organization_id: string;
          space_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_user_id?: string | null;
          building_id: string;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type: string;
          id?: never;
          location_token_id: string;
          organization_id: string;
          space_id: string;
        };
        Update: {
          actor_user_id?: string | null;
          building_id?: string;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type?: string;
          id?: never;
          location_token_id?: string;
          organization_id?: string;
          space_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_code_events_token";
            columns: ["organization_id", "location_token_id"];
            isOneToOne: false;
            referencedRelation: "location_tokens";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      location_tokens: {
        Row: {
          building_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          organization_id: string;
          public_code: string | null;
          public_label: string | null;
          reprintable: boolean | null;
          revoked_at: string | null;
          revoked_by: string | null;
          space_id: string;
          status: Database["public"]["Enums"]["location_token_status"];
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id: string;
          public_code?: string | null;
          public_label?: string | null;
          reprintable?: never;
          revoked_at?: string | null;
          revoked_by?: string | null;
          space_id: string;
          status?: Database["public"]["Enums"]["location_token_status"];
          token_hash: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id?: string;
          public_code?: string | null;
          public_label?: string | null;
          reprintable?: never;
          revoked_at?: string | null;
          revoked_by?: string | null;
          space_id?: string;
          status?: Database["public"]["Enums"]["location_token_status"];
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_tokens_space_same_building";
            columns: ["organization_id", "building_id", "space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
        ];
      };
      maintenance_personnel: {
        Row: {
          company_name: string | null;
          created_at: string;
          created_by: string | null;
          display_name: string;
          email: string | null;
          id: string;
          is_active: boolean;
          kind: Database["public"]["Enums"]["personnel_kind"];
          membership_id: string | null;
          organization_id: string;
          phone: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          display_name: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          kind: Database["public"]["Enums"]["personnel_kind"];
          membership_id?: string | null;
          organization_id: string;
          phone?: string | null;
          updated_at?: string;
        };
        Update: {
          company_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          display_name?: string;
          email?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: Database["public"]["Enums"]["personnel_kind"];
          membership_id?: string | null;
          organization_id?: string;
          phone?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "maintenance_personnel_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "personnel_membership_same_org";
            columns: ["organization_id", "membership_id"];
            isOneToOne: false;
            referencedRelation: "organization_memberships";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      occupancies: {
        Row: {
          building_id: string;
          created_at: string;
          created_by: string | null;
          during: unknown;
          ends_on: string | null;
          id: string;
          occupancy_type: Database["public"]["Enums"]["occupancy_type"];
          organization_id: string;
          space_id: string;
          starts_on: string;
          tenant_company_id: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          created_by?: string | null;
          during?: never;
          ends_on?: string | null;
          id?: string;
          occupancy_type: Database["public"]["Enums"]["occupancy_type"];
          organization_id: string;
          space_id: string;
          starts_on: string;
          tenant_company_id: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          created_by?: string | null;
          during?: never;
          ends_on?: string | null;
          id?: string;
          occupancy_type?: Database["public"]["Enums"]["occupancy_type"];
          organization_id?: string;
          space_id?: string;
          starts_on?: string;
          tenant_company_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "occupancies_space_same_building";
            columns: ["organization_id", "building_id", "space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
          {
            foreignKeyName: "occupancies_tenant_same_org";
            columns: ["organization_id", "tenant_company_id"];
            isOneToOne: false;
            referencedRelation: "tenant_companies";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      organization_memberships: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          organization_id: string;
          role: Database["public"]["Enums"]["membership_role"];
          status: Database["public"]["Enums"]["membership_status"];
          tenant_company_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id: string;
          role: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          tenant_company_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id?: string;
          role?: Database["public"]["Enums"]["membership_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          tenant_company_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "memberships_tenant_company_same_org";
            columns: ["organization_id", "tenant_company_id"];
            isOneToOne: false;
            referencedRelation: "tenant_companies";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "organization_memberships_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      organizations: {
        Row: {
          created_at: string;
          id: string;
          locale: string;
          name: string;
          slug: string;
          timezone: string;
          tracking_expiry_days: number;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          locale?: string;
          name: string;
          slug: string;
          timezone?: string;
          tracking_expiry_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          locale?: string;
          name?: string;
          slug?: string;
          timezone?: string;
          tracking_expiry_days?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      personnel_building_scopes: {
        Row: {
          building_id: string;
          created_at: string;
          created_by: string | null;
          organization_id: string;
          personnel_id: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          created_by?: string | null;
          organization_id: string;
          personnel_id: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          created_by?: string | null;
          organization_id?: string;
          personnel_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "scopes_building_same_org";
            columns: ["organization_id", "building_id"];
            isOneToOne: false;
            referencedRelation: "buildings";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "scopes_personnel_same_org";
            columns: ["organization_id", "personnel_id"];
            isOneToOne: false;
            referencedRelation: "maintenance_personnel";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string;
          locale: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          display_name?: string;
          locale?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          display_name?: string;
          locale?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      spaces: {
        Row: {
          building_id: string;
          created_at: string;
          floor_id: string;
          id: string;
          is_reportable: boolean;
          kind: Database["public"]["Enums"]["space_kind"];
          name: string;
          organization_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          building_id: string;
          created_at?: string;
          floor_id: string;
          id?: string;
          is_reportable?: boolean;
          kind: Database["public"]["Enums"]["space_kind"];
          name: string;
          organization_id: string;
          updated_at?: string;
        };
        Update: {
          building_id?: string;
          created_at?: string;
          floor_id?: string;
          id?: string;
          is_reportable?: boolean;
          kind?: Database["public"]["Enums"]["space_kind"];
          name?: string;
          organization_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "spaces_floor_same_building";
            columns: ["organization_id", "building_id", "floor_id"];
            isOneToOne: false;
            referencedRelation: "floors";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
        ];
      };
      support_access_grants: {
        Row: {
          created_at: string;
          expires_at: string;
          granted_by: string;
          id: string;
          organization_id: string;
          platform_user_id: string;
          reason: string;
          revoked_at: string | null;
          revoked_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expires_at: string;
          granted_by?: string;
          id?: string;
          organization_id: string;
          platform_user_id: string;
          reason: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
        };
        Update: {
          created_at?: string;
          expires_at?: string;
          granted_by?: string;
          id?: string;
          organization_id?: string;
          platform_user_id?: string;
          reason?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "support_access_grants_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      tenant_companies: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          organization_id: string;
          status: Database["public"]["Enums"]["tenant_company_status"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          organization_id: string;
          status?: Database["public"]["Enums"]["tenant_company_status"];
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          organization_id?: string;
          status?: Database["public"]["Enums"]["tenant_company_status"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tenant_companies_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      ticket_assignments: {
        Row: {
          assigned_at: string;
          assigned_by: string;
          end_reason: string | null;
          ended_at: string | null;
          ended_by: string | null;
          id: string;
          organization_id: string;
          personnel_id: string;
          ticket_id: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_at?: string;
          assigned_by: string;
          end_reason?: string | null;
          ended_at?: string | null;
          ended_by?: string | null;
          id?: string;
          organization_id: string;
          personnel_id: string;
          ticket_id: string;
        };
        Update: {
          assigned_at?: string;
          assigned_by?: string;
          end_reason?: string | null;
          ended_at?: string | null;
          ended_by?: string | null;
          id?: string;
          organization_id?: string;
          personnel_id?: string;
          ticket_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "assignments_personnel_same_org";
            columns: ["organization_id", "personnel_id"];
            isOneToOne: false;
            referencedRelation: "maintenance_personnel";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "assignments_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "assignments_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      ticket_attachment_content: {
        Row: {
          attachment_id: string;
          content: string;
          organization_id: string;
        };
        ComputedFields: never;
        Insert: {
          attachment_id: string;
          content: string;
          organization_id: string;
        };
        Update: {
          attachment_id?: string;
          content?: string;
          organization_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ticket_attachment_content_same_org";
            columns: ["organization_id", "attachment_id"];
            isOneToOne: false;
            referencedRelation: "ticket_attachments";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      ticket_attachments: {
        Row: {
          byte_size: number;
          content_type: string;
          created_at: string;
          height: number | null;
          id: string;
          organization_id: string;
          sha256: string | null;
          status: Database["public"]["Enums"]["attachment_status"];
          storage_path: string;
          ticket_id: string;
          validated_at: string | null;
          width: number | null;
        };
        ComputedFields: never;
        Insert: {
          byte_size: number;
          content_type: string;
          created_at?: string;
          height?: number | null;
          id?: string;
          organization_id: string;
          sha256?: string | null;
          status?: Database["public"]["Enums"]["attachment_status"];
          storage_path: string;
          ticket_id: string;
          validated_at?: string | null;
          width?: number | null;
        };
        Update: {
          byte_size?: number;
          content_type?: string;
          created_at?: string;
          height?: number | null;
          id?: string;
          organization_id?: string;
          sha256?: string | null;
          status?: Database["public"]["Enums"]["attachment_status"];
          storage_path?: string;
          ticket_id?: string;
          validated_at?: string | null;
          width?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "ticket_attachments_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "ticket_attachments_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      ticket_events: {
        Row: {
          actor_kind: string;
          actor_user_id: string | null;
          created_at: string;
          data: NonNullable<Json>;
          event_type: string;
          id: number;
          organization_id: string;
          ticket_id: string;
          visibility: Database["public"]["Enums"]["ticket_event_visibility"];
        };
        ComputedFields: never;
        Insert: {
          actor_kind: string;
          actor_user_id?: string | null;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type: string;
          id?: never;
          organization_id: string;
          ticket_id: string;
          visibility: Database["public"]["Enums"]["ticket_event_visibility"];
        };
        Update: {
          actor_kind?: string;
          actor_user_id?: string | null;
          created_at?: string;
          data?: NonNullable<Json>;
          event_type?: string;
          id?: never;
          organization_id?: string;
          ticket_id?: string;
          visibility?: Database["public"]["Enums"]["ticket_event_visibility"];
        };
        Relationships: [
          {
            foreignKeyName: "ticket_events_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "ticket_events_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      ticket_reopen_requests: {
        Row: {
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_reason: string | null;
          id: string;
          organization_id: string;
          reason: string;
          requested_by_kind: string;
          requested_by_user: string | null;
          status: string;
          ticket_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_reason?: string | null;
          id?: string;
          organization_id: string;
          reason: string;
          requested_by_kind: string;
          requested_by_user?: string | null;
          status?: string;
          ticket_id: string;
        };
        Update: {
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_reason?: string | null;
          id?: string;
          organization_id?: string;
          reason?: string;
          requested_by_kind?: string;
          requested_by_user?: string | null;
          status?: string;
          ticket_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reopen_requests_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "reopen_requests_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      tickets: {
        Row: {
          acknowledged_at: string | null;
          building_id: string;
          cancelled_at: string | null;
          category_id: string;
          closed_at: string | null;
          closed_by_kind: string | null;
          closed_by_user: string | null;
          closure_type: Database["public"]["Enums"]["closure_type"] | null;
          created_at: string;
          description: string;
          has_contact: boolean | null;
          id: string;
          last_activity_at: string;
          location_token_id: string | null;
          organization_id: string;
          priority: Database["public"]["Enums"]["ticket_priority"];
          reference: string;
          reopen_count: number;
          reporter_email: string | null;
          reporter_name: string | null;
          reporter_phone: string | null;
          resolved_at: string | null;
          search_text: string;
          source: Database["public"]["Enums"]["ticket_source"];
          space_id: string;
          status: Database["public"]["Enums"]["ticket_status"];
          tenant_company_id_at_report: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          acknowledged_at?: string | null;
          building_id: string;
          cancelled_at?: string | null;
          category_id: string;
          closed_at?: string | null;
          closed_by_kind?: string | null;
          closed_by_user?: string | null;
          closure_type?: Database["public"]["Enums"]["closure_type"] | null;
          created_at?: string;
          description: string;
          has_contact?: never;
          id?: string;
          last_activity_at?: string;
          location_token_id?: string | null;
          organization_id: string;
          priority?: Database["public"]["Enums"]["ticket_priority"];
          reference: string;
          reopen_count?: number;
          reporter_email?: string | null;
          reporter_name?: string | null;
          reporter_phone?: string | null;
          resolved_at?: string | null;
          search_text?: string;
          source: Database["public"]["Enums"]["ticket_source"];
          space_id: string;
          status?: Database["public"]["Enums"]["ticket_status"];
          tenant_company_id_at_report?: string | null;
          updated_at?: string;
        };
        Update: {
          acknowledged_at?: string | null;
          building_id?: string;
          cancelled_at?: string | null;
          category_id?: string;
          closed_at?: string | null;
          closed_by_kind?: string | null;
          closed_by_user?: string | null;
          closure_type?: Database["public"]["Enums"]["closure_type"] | null;
          created_at?: string;
          description?: string;
          has_contact?: never;
          id?: string;
          last_activity_at?: string;
          location_token_id?: string | null;
          organization_id?: string;
          priority?: Database["public"]["Enums"]["ticket_priority"];
          reference?: string;
          reopen_count?: number;
          reporter_email?: string | null;
          reporter_name?: string | null;
          reporter_phone?: string | null;
          resolved_at?: string | null;
          search_text?: string;
          source?: Database["public"]["Enums"]["ticket_source"];
          space_id?: string;
          status?: Database["public"]["Enums"]["ticket_status"];
          tenant_company_id_at_report?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tickets_category_same_org";
            columns: ["organization_id", "category_id"];
            isOneToOne: false;
            referencedRelation: "issue_categories";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "tickets_location_token_matches_space";
            columns: ["location_token_id", "organization_id", "building_id", "space_id"];
            isOneToOne: false;
            referencedRelation: "location_tokens";
            referencedColumns: ["id", "organization_id", "building_id", "space_id"];
          },
          {
            foreignKeyName: "tickets_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tickets_space_same_building";
            columns: ["organization_id", "building_id", "space_id"];
            isOneToOne: false;
            referencedRelation: "spaces";
            referencedColumns: ["organization_id", "building_id", "id"];
          },
          {
            foreignKeyName: "tickets_tenant_same_org";
            columns: ["organization_id", "tenant_company_id_at_report"];
            isOneToOne: false;
            referencedRelation: "tenant_companies";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
      tracking_tokens: {
        Row: {
          created_at: string;
          expires_at: string | null;
          id: string;
          organization_id: string;
          revoked_at: string | null;
          ticket_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          organization_id: string;
          revoked_at?: string | null;
          ticket_id: string;
          token_hash: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          organization_id?: string;
          revoked_at?: string | null;
          ticket_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tracking_tokens_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "ticket_inbox";
            referencedColumns: ["organization_id", "id"];
          },
          {
            foreignKeyName: "tracking_tokens_ticket_same_org";
            columns: ["organization_id", "ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["organization_id", "id"];
          },
        ];
      };
    };
    Views: {
      ticket_inbox: {
        Row: {
          assignee_name: string | null;
          assignee_personnel_id: string | null;
          building_id: string;
          building_name: string;
          category_key: string;
          category_label: string;
          created_at: string;
          description: string;
          floor_label: string;
          has_contact: boolean | null;
          id: string;
          last_activity_at: string;
          organization_id: string;
          priority: Database["public"]["Enums"]["ticket_priority"];
          reference: string;
          search_text: string;
          space_name: string;
          status: Database["public"]["Enums"]["ticket_status"];
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "tickets_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      building_accept_operations: {
        Args: { p_acceptance_ticket_id?: string; p_building_id: string; p_organization_id: string };
        Returns: string;
      };
      building_go_live_status: {
        Args: { p_building_id: string; p_organization_id: string };
        Returns: Json;
      };
      building_set_emergency: {
        Args: { p_building_id: string; p_message: string; p_phone: string };
        Returns: undefined;
      };
      building_withdraw_acceptance: {
        Args: { p_building_id: string; p_organization_id: string; p_reason: string };
        Returns: undefined;
      };
      company_ticket: {
        Args: { p_ticket_id: string };
        Returns: {
          category_label: string;
          closure_type: string;
          events: Json;
          location_label: string;
          reference: string;
          reopen_pending: boolean;
          reported_at: string;
          status: string;
        }[];
      };
      company_ticket_action: {
        Args: {
          p_action: string;
          p_expected_status: string;
          p_reason?: string;
          p_ticket_id: string;
        };
        Returns: string;
      };
      company_tickets: {
        Args: { p_organization_id: string };
        Returns: {
          category_label: string;
          closure_type: string;
          last_activity_at: string;
          location_label: string;
          reference: string;
          reported_at: string;
          status: string;
          ticket_id: string;
        }[];
      };
      inbox_search: {
        Args: {
          p_assignee?: string;
          p_building?: string;
          p_category?: string;
          p_limit?: number;
          p_offset?: number;
          p_organization_id: string;
          p_priority?: string;
          p_query: string;
          p_sort?: string;
          p_status?: string;
        };
        Returns: {
          assignee_name: string;
          building_id: string;
          building_name: string;
          category_label: string;
          created_at: string;
          description: string;
          floor_label: string;
          id: string;
          last_activity_at: string;
          priority: Database["public"]["Enums"]["ticket_priority"];
          reference: string;
          space_name: string;
          status: Database["public"]["Enums"]["ticket_status"];
        }[];
      };
      incident_acknowledge: {
        Args: { p_incident_id: string; p_key: string; p_ticket_ids: string[] };
        Returns: {
          outcome: string;
          reason: string;
          reference: string;
          ticket_id: string;
        }[];
      };
      incident_acknowledgment_preview: {
        Args: { p_incident_id: string };
        Returns: {
          eligible: boolean;
          reason: string;
          reference: string;
          status: string;
          ticket_id: string;
        }[];
      };
      incident_add_note: { Args: { p_body: string; p_incident_id: string }; Returns: undefined };
      incident_create: {
        Args: {
          p_building_id: string;
          p_description: string;
          p_ticket_ids: string[];
          p_title: string;
        };
        Returns: string;
      };
      incident_link: { Args: { p_incident_id: string; p_ticket_id: string }; Returns: undefined };
      incident_publish_update: {
        Args: { p_body: string; p_incident_id: string; p_key: string };
        Returns: number;
      };
      incident_resolution_preview: {
        Args: { p_incident_id: string };
        Returns: {
          eligible: boolean;
          reason: string;
          reference: string;
          status: string;
          ticket_id: string;
        }[];
      };
      incident_resolve: {
        Args: { p_incident_id: string; p_note: string; p_ticket_ids: string[] };
        Returns: {
          outcome: string;
          reference: string;
          ticket_id: string;
        }[];
      };
      incident_set_owner: {
        Args: { p_incident_id: string; p_personnel_id: string };
        Returns: undefined;
      };
      incident_transition: {
        Args: { p_action: string; p_incident_id: string; p_reason?: string };
        Returns: undefined;
      };
      incident_unlink: {
        Args: { p_incident_id: string; p_reason: string; p_ticket_id: string };
        Returns: undefined;
      };
      location_code_for_print: { Args: { p_location_token_id: string }; Returns: string };
      my_assignments: {
        Args: { p_include_ended?: boolean; p_organization_id: string };
        Returns: {
          assigned_at: string;
          building_name: string;
          building_timezone: string;
          category_label: string;
          ended_at: string;
          floor_label: string;
          last_activity_at: string;
          priority: Database["public"]["Enums"]["ticket_priority"];
          reference: string;
          space_name: string;
          status: Database["public"]["Enums"]["ticket_status"];
          ticket_id: string;
        }[];
      };
      ticket_acknowledge: { Args: { p_ticket_id: string }; Returns: undefined };
      ticket_actor_names: {
        Args: { p_ticket_id: string };
        Returns: {
          display_name: string;
          user_id: string;
        }[];
      };
      ticket_add_note: {
        Args: {
          p_body: string;
          p_channel?: string;
          p_on_behalf_assignment_id?: string;
          p_ticket_id: string;
        };
        Returns: undefined;
      };
      ticket_assign: {
        Args: { p_expected_personnel_id?: string; p_personnel_id: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_cancel: {
        Args: { p_note?: string; p_reason: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_close_reviewed: {
        Args: { p_reason: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_decline_reopen: {
        Args: { p_reason: string; p_request_id: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_header: {
        Args: { p_ticket_id: string };
        Returns: {
          assignee_name: string;
          assignee_personnel_id: string;
          building_name: string;
          building_timezone: string;
          category_label: string;
          floor_label: string;
          space_name: string;
        }[];
      };
      ticket_notifications: {
        Args: { p_ticket_id: string };
        Returns: {
          attempts: number;
          created_at: string;
          event_type: string;
          recipient_kind: string;
          sent_at: string;
          status: string;
        }[];
      };
      ticket_propose_update: { Args: { p_body: string; p_ticket_id: string }; Returns: undefined };
      ticket_publish_update: {
        Args: { p_body: string; p_proposal_event_id?: number; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_record_coordination: {
        Args: {
          p_assignment_id: string;
          p_channel: string;
          p_kind: string;
          p_note?: string;
          p_ticket_id: string;
        };
        Returns: number;
      };
      ticket_reject_resolution: {
        Args: { p_reason: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_reopen: {
        Args: { p_reason: string; p_request_id?: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_reporter_contact: {
        Args: { p_ticket_id: string };
        Returns: {
          reporter_email: string;
          reporter_name: string;
          reporter_phone: string;
        }[];
      };
      ticket_resolve: {
        Args: {
          p_channel?: string;
          p_note: string;
          p_on_behalf_assignment_id?: string;
          p_ticket_id: string;
        };
        Returns: undefined;
      };
      ticket_retract_event: {
        Args: { p_event_id: number; p_reason: string; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_revoke_tracking: { Args: { p_ticket_id: string }; Returns: number };
      ticket_set_priority: {
        Args: { p_priority: Database["public"]["Enums"]["ticket_priority"]; p_ticket_id: string };
        Returns: undefined;
      };
      ticket_start_work: {
        Args: { p_channel?: string; p_on_behalf_assignment_id?: string; p_ticket_id: string };
        Returns: undefined;
      };
    };
    Enums: {
      attachment_status: "pending" | "validated" | "rejected";
      closure_type: "tenant_confirmed" | "management_reviewed";
      incident_status: "open" | "in_progress" | "resolved" | "closed";
      location_token_status: "active" | "revoked";
      membership_role: "org_admin" | "building_manager" | "technician" | "tenant_rep";
      membership_status: "active" | "suspended";
      occupancy_type: "exclusive" | "shared";
      personnel_kind: "staff" | "contractor";
      platform_staff_role: "support" | "operations";
      space_kind:
        | "office"
        | "storage"
        | "parking"
        | "shared_office"
        | "meeting_room"
        | "common_area"
        | "restroom"
        | "kitchen"
        | "plant_room"
        | "other";
      tenant_company_status: "active" | "former";
      ticket_event_visibility: "public" | "internal";
      ticket_priority: "low" | "normal" | "high" | "urgent";
      ticket_source: "guest_qr" | "staff";
      ticket_status:
        | "reported"
        | "acknowledged"
        | "assigned"
        | "in_progress"
        | "resolved"
        | "closed"
        | "reopened"
        | "cancelled";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      attachment_status: ["pending", "validated", "rejected"],
      closure_type: ["tenant_confirmed", "management_reviewed"],
      incident_status: ["open", "in_progress", "resolved", "closed"],
      location_token_status: ["active", "revoked"],
      membership_role: ["org_admin", "building_manager", "technician", "tenant_rep"],
      membership_status: ["active", "suspended"],
      occupancy_type: ["exclusive", "shared"],
      personnel_kind: ["staff", "contractor"],
      platform_staff_role: ["support", "operations"],
      space_kind: [
        "office",
        "storage",
        "parking",
        "shared_office",
        "meeting_room",
        "common_area",
        "restroom",
        "kitchen",
        "plant_room",
        "other",
      ],
      tenant_company_status: ["active", "former"],
      ticket_event_visibility: ["public", "internal"],
      ticket_priority: ["low", "normal", "high", "urgent"],
      ticket_source: ["guest_qr", "staff"],
      ticket_status: [
        "reported",
        "acknowledged",
        "assigned",
        "in_progress",
        "resolved",
        "closed",
        "reopened",
        "cancelled",
      ],
    },
  },
} as const;
