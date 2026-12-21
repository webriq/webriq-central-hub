export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export interface Database {
  hr: {
    Tables: {
      employees: {
        Row: {
          id: string;
          profile_id: string;
          employee_number: string | null;
          full_name: string;
          department: string | null;
          position: string | null;
          employment_type: "full_time" | "part_time" | "contract";
          manager_id: string | null;
          date_hired: string | null;
          date_separated: string | null;
          status: "active" | "on_leave" | "separated";
          emergency_contact: Json | null;
          meta: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          employee_number?: string | null;
          full_name: string;
          department?: string | null;
          position?: string | null;
          employment_type: "full_time" | "part_time" | "contract";
          manager_id?: string | null;
          date_hired?: string | null;
          date_separated?: string | null;
          status?: "active" | "on_leave" | "separated";
          emergency_contact?: Json | null;
          meta?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          employee_number?: string | null;
          full_name?: string;
          department?: string | null;
          position?: string | null;
          employment_type?: "full_time" | "part_time" | "contract";
          manager_id?: string | null;
          date_hired?: string | null;
          date_separated?: string | null;
          status?: "active" | "on_leave" | "separated";
          emergency_contact?: Json | null;
          meta?: Json | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "employees_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_manager_id_fkey";
            columns: ["manager_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          }
        ];
      };
      attendance_punches: {
        Row: {
          id: string;
          employee_id: string;
          punched_at: string;
          direction: "in" | "out";
          ip: string | null;
          geo: string | null;
          device: string | null;
        };
        Insert: {
          id?: string;
          employee_id: string;
          punched_at: string;
          direction: "in" | "out";
          ip?: string | null;
          geo?: string | null;
          device?: string | null;
        };
        Update: {
          id?: string;
          employee_id?: string;
          punched_at?: string;
          direction?: "in" | "out";
          ip?: string | null;
          geo?: string | null;
          device?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_punches_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          }
        ];
      };
      attendance_days: {
        Row: {
          id: string;
          employee_id: string;
          work_date: string;
          status: "present" | "late" | "half_day" | "absent" | "on_leave" | "holiday" | "rest_day";
          first_in: string | null;
          last_out: string | null;
          total_hours: number | null;
          correction_of: string | null;
          corrected_by: string | null;
        };
        Insert: {
          id?: string;
          employee_id: string;
          work_date: string;
          status: "present" | "late" | "half_day" | "absent" | "on_leave" | "holiday" | "rest_day";
          first_in?: string | null;
          last_out?: string | null;
          total_hours?: number | null;
          correction_of?: string | null;
          corrected_by?: string | null;
        };
        Update: {
          id?: string;
          employee_id?: string;
          work_date?: string;
          status?: "present" | "late" | "half_day" | "absent" | "on_leave" | "holiday" | "rest_day";
          first_in?: string | null;
          last_out?: string | null;
          total_hours?: number | null;
          correction_of?: string | null;
          corrected_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_days_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          }
        ];
      };
      leave_types: {
        Row: {
          id: string;
          name: string;
          code: string;
          paid: boolean;
          accrual_rule: Json | null;
          carry_over_cap: number | null;
          active: boolean;
        };
        Insert: {
          id?: string;
          name: string;
          code: string;
          paid?: boolean;
          accrual_rule?: Json | null;
          carry_over_cap?: number | null;
          active?: boolean;
        };
        Update: {
          id?: string;
          name?: string;
          code?: string;
          paid?: boolean;
          accrual_rule?: Json | null;
          carry_over_cap?: number | null;
          active?: boolean;
        };
        Relationships: [];
      };
      leave_balances: {
        Row: {
          id: string;
          employee_id: string;
          leave_type_id: string;
          year: number;
          accrued: number;
          used: number;
          balance: number;
        };
        Insert: {
          id?: string;
          employee_id: string;
          leave_type_id: string;
          year: number;
          accrued?: number;
          used?: number;
        };
        Update: {
          id?: string;
          employee_id?: string;
          leave_type_id?: string;
          year?: number;
          accrued?: number;
          used?: number;
        };
        Relationships: [
          {
            foreignKeyName: "leave_balances_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_balances_leave_type_id_fkey";
            columns: ["leave_type_id"];
            isOneToOne: false;
            referencedRelation: "leave_types";
            referencedColumns: ["id"];
          }
        ];
      };
      leave_requests: {
        Row: {
          id: string;
          employee_id: string;
          leave_type_id: string;
          start_date: string;
          end_date: string;
          half_day: boolean;
          reason: string | null;
          attachment_path: string | null;
          status: "pending" | "approved" | "rejected" | "cancelled";
          approver_id: string | null;
          decided_at: string | null;
          decision_note: string | null;
          team_emails: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          leave_type_id: string;
          start_date: string;
          end_date: string;
          half_day?: boolean;
          reason?: string | null;
          attachment_path?: string | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
          decided_at?: string | null;
          decision_note?: string | null;
          team_emails?: string[];
          created_at?: string;
        };
        Update: {
          id?: string;
          employee_id?: string;
          leave_type_id?: string;
          start_date?: string;
          end_date?: string;
          half_day?: boolean;
          reason?: string | null;
          attachment_path?: string | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
          decided_at?: string | null;
          decision_note?: string | null;
          team_emails?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "leave_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_requests_leave_type_id_fkey";
            columns: ["leave_type_id"];
            isOneToOne: false;
            referencedRelation: "leave_types";
            referencedColumns: ["id"];
          }
        ];
      };
      timesheets: {
        Row: {
          id: string;
          employee_id: string;
          week_start: string;
          status: "draft" | "submitted" | "approved" | "locked";
          submitted_at: string | null;
          approved_by: string | null;
          approved_at: string | null;
        };
        Insert: {
          id?: string;
          employee_id: string;
          week_start: string;
          status?: "draft" | "submitted" | "approved" | "locked";
          submitted_at?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
        };
        Update: {
          id?: string;
          employee_id?: string;
          week_start?: string;
          status?: "draft" | "submitted" | "approved" | "locked";
          submitted_at?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "timesheets_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          }
        ];
      };
      announcements: {
        Row: {
          id: string;
          title: string;
          body: string;
          pinned: boolean;
          author_id: string;
          published_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          body: string;
          pinned?: boolean;
          author_id: string;
          published_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          body?: string;
          pinned?: boolean;
          author_id?: string;
          published_at?: string;
        };
        Relationships: [];
      };
      hr_requests: {
        Row: {
          id: string;
          employee_id: string;
          request_type: string;
          details: Json | null;
          status: "pending" | "approved" | "rejected" | "cancelled";
          approver_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          request_type: string;
          details?: Json | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          employee_id?: string;
          request_type?: string;
          details?: Json | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "hr_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          }
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
  public: {
    Tables: {
      // Task 508 — migration 196. Catalog: src/lib/permissions/catalog.ts.
      role_permissions: {
        Row: {
          role: "pm" | "developer" | "marketing" | "hr" | "client";
          action: string;
          scope: "all" | "member" | "own" | "none";
          params: Json | null;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          role: "pm" | "developer" | "marketing" | "hr" | "client";
          action: string;
          scope: "all" | "member" | "own" | "none";
          params?: Json | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Update: {
          scope?: "all" | "member" | "own" | "none";
          params?: Json | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      // Task 512 (migration 219): written by the log trigger and the RPCs only; no client writes.
      deadline_changes: {
        Row: {
          id: number;
          entity_type: "task" | "ticket" | "project_phase" | "project_deliverable";
          entity_id: string;
          old_date: string | null;
          new_date: string | null;
          reason: "scope_change" | "client_delay" | "internal" | "baseline_correction" | null;
          note: string | null;
          linked_task_id: string | null;
          recorded_at: string;
          recorded_by: string | null;
          reason_set_at: string | null;
          decision: "approve" | "acknowledge" | "reject" | null;
          decision_note: string | null;
          approved_by: string | null;
          approved_at: string | null;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      // Task 511 (migration 217): filled by triggers only (SECURITY DEFINER log_status_event); no client writes.
      status_events: {
        Row: {
          id: number;
          entity_type: "task" | "inbox" | "ticket" | "project_phase" | "project_deliverable";
          entity_id: string;
          from_status: string | null;
          to_status: string | null;
          reason: string | null;
          note: string | null;
          actor_id: string | null;
          at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      // Task 523 (migration 223): inserts go through set_status_with_acceptance() or the outcomes POST; no update or delete.
      acceptance_reviews: {
        Row: {
          id: string;
          entity_type: "task" | "ticket";
          entity_id: string;
          exit_event_id: number;
          submission_no: number;
          outcome: "accepted" | "accepted_minor" | "major_correction" | "new_request";
          return_reason: "not_as_instructed" | "client_changed" | "new_scope" | null;
          note: string | null;
          recorded_by: string | null;
          recorded_at: string;
        };
        Insert: {
          exit_event_id: number;
          outcome: "accepted" | "accepted_minor" | "major_correction" | "new_request";
          return_reason?: "not_as_instructed" | "client_changed" | "new_scope" | null;
          note?: string | null;
          recorded_by?: string | null;
          entity_type?: "task" | "ticket";
          entity_id?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      // Task 529 (migration 227). Status changes only through set_improvement_live / verify_improvement; is_test is set by a trigger.
      improvements: {
        Row: {
          id: string;
          title: string;
          description: string | null;
          status: "proposed" | "live" | "verified";
          live_at: string | null;
          wiki_page_id: string | null;
          evidence: string | null;
          metric_before: string | null;
          metric_after: string | null;
          submitted_by: string;
          verified_by: string | null;
          verified_at: string | null;
          is_test: boolean;
          created_at: string;
        };
        Insert: {
          title: string;
          description?: string | null;
          status?: "proposed" | "live";
          wiki_page_id?: string | null;
          submitted_by?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      // Task 529 (migration 227). Written by the snapshot cron only (service_role); frozen rows can never change.
      scorecard_snapshots: {
        Row: {
          id: number;
          period_type: "day" | "quarter";
          period: string;
          quarter: string;
          measure: "ontime" | "sla" | "firstpass" | "rework" | "process" | "improve" | "team";
          good: number | null;
          total: number | null;
          points: number;
          nothing_due: boolean;
          complete: boolean | null;
          frozen: boolean;
          created_at: string;
        };
        Insert: {
          period_type: "day" | "quarter";
          period: string;
          quarter: string;
          measure: "ontime" | "sla" | "firstpass" | "rework" | "process" | "improve" | "team";
          good?: number | null;
          total?: number | null;
          points: number;
          nothing_due?: boolean;
          complete?: boolean | null;
          frozen?: boolean;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      role_permissions_history: {
        Row: {
          id: string;
          role: string;
          action: string;
          old_scope: string | null;
          new_scope: string | null;
          old_params: Json | null;
          new_params: Json | null;
          changed_by: string | null;
          changed_at: string;
        };
        // Filled by trigger only; no client writes.
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      hr_employees: {
        Row: {
          id: string;
          profile_id: string;
          employee_number: string | null;
          full_name: string;
          department: string | null;
          position: string | null;
          employment_type: "full_time" | "part_time" | "contract";
          manager_id: string | null;
          date_hired: string | null;
          date_separated: string | null;
          status: "active" | "on_leave" | "separated";
          emergency_contact: Json | null;
          meta: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          employee_number?: string | null;
          full_name: string;
          department?: string | null;
          position?: string | null;
          employment_type: "full_time" | "part_time" | "contract";
          manager_id?: string | null;
          date_hired?: string | null;
          date_separated?: string | null;
          status?: "active" | "on_leave" | "separated";
          emergency_contact?: Json | null;
          meta?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          employee_number?: string | null;
          full_name?: string;
          department?: string | null;
          position?: string | null;
          employment_type?: "full_time" | "part_time" | "contract";
          manager_id?: string | null;
          date_hired?: string | null;
          date_separated?: string | null;
          status?: "active" | "on_leave" | "separated";
          emergency_contact?: Json | null;
          meta?: Json | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hr_employees_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hr_employees_manager_id_fkey";
            columns: ["manager_id"];
            isOneToOne: false;
            referencedRelation: "hr_employees";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_leave_types: {
        Row: {
          id: string;
          name: string;
          code: string;
          paid: boolean;
          accrual_rule: Json | null;
          carry_over_cap: number | null;
          active: boolean;
        };
        Insert: {
          id?: string;
          name: string;
          code: string;
          paid?: boolean;
          accrual_rule?: Json | null;
          carry_over_cap?: number | null;
          active?: boolean;
        };
        Update: {
          id?: string;
          name?: string;
          code?: string;
          paid?: boolean;
          accrual_rule?: Json | null;
          carry_over_cap?: number | null;
          active?: boolean;
        };
        Relationships: [];
      };
      hr_leave_requests: {
        Row: {
          id: string;
          employee_id: string;
          leave_type_id: string;
          start_date: string;
          end_date: string;
          half_day: boolean;
          reason: string | null;
          attachment_path: string | null;
          status: "pending" | "approved" | "rejected" | "cancelled";
          approver_id: string | null;
          decided_at: string | null;
          decision_note: string | null;
          team_emails: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          leave_type_id: string;
          start_date: string;
          end_date: string;
          half_day?: boolean;
          reason?: string | null;
          attachment_path?: string | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
          decided_at?: string | null;
          decision_note?: string | null;
          team_emails?: string[];
          created_at?: string;
        };
        Update: {
          id?: string;
          employee_id?: string;
          leave_type_id?: string;
          start_date?: string;
          end_date?: string;
          half_day?: boolean;
          reason?: string | null;
          attachment_path?: string | null;
          status?: "pending" | "approved" | "rejected" | "cancelled";
          approver_id?: string | null;
          decided_at?: string | null;
          decision_note?: string | null;
          team_emails?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "hr_leave_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "hr_employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hr_leave_requests_leave_type_id_fkey";
            columns: ["leave_type_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_types";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_holidays: {
        Row: {
          id: string;
          name: string;
          holiday_date: string;
          kind: "regular" | "special" | "company";
          note: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          holiday_date: string;
          kind?: "regular" | "special" | "company";
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          holiday_date?: string;
          kind?: "regular" | "special" | "company";
          note?: string | null;
        };
        Relationships: [];
      };
      hr_leave_allotment_periods: {
        Row: {
          id: string;
          leave_type_id: string;
          period_start: string;
          period_end: string;
          days_allotted: number | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          leave_type_id: string;
          period_start: string;
          period_end: string;
          days_allotted?: number | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          leave_type_id?: string;
          period_start?: string;
          period_end?: string;
          days_allotted?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "hr_leave_allotment_periods_leave_type_id_fkey";
            columns: ["leave_type_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_types";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_leave_request_notes: {
        Row: {
          id: string;
          leave_request_id: string;
          author_id: string;
          body: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          leave_request_id: string;
          author_id: string;
          body: string;
          created_at?: string;
        };
        Update: {
          body?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hr_leave_request_notes_leave_request_id_fkey";
            columns: ["leave_request_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_requests";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_leave_adjustments: {
        Row: {
          id: string;
          employee_id: string;
          leave_type_id: string;
          period_id: string;
          days_used_before: number;
          note: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          leave_type_id: string;
          period_id: string;
          days_used_before?: number;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          days_used_before?: number;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "hr_leave_adjustments_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "hr_employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hr_leave_adjustments_leave_type_id_fkey";
            columns: ["leave_type_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_types";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hr_leave_adjustments_period_id_fkey";
            columns: ["period_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_allotment_periods";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_holiday_reminders_sent: {
        Row: {
          holiday_id: string;
          days_before: number;
          sent_at: string;
        };
        Insert: {
          holiday_id: string;
          days_before: number;
          sent_at?: string;
        };
        Update: {
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hr_holiday_reminders_sent_holiday_id_fkey";
            columns: ["holiday_id"];
            isOneToOne: false;
            referencedRelation: "hr_holidays";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_leave_allotment_overrides: {
        Row: {
          id: string;
          employee_id: string;
          period_id: string;
          days_allotted: number;
          note: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          period_id: string;
          days_allotted: number;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          days_allotted?: number;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "hr_leave_allotment_overrides_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "hr_employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "hr_leave_allotment_overrides_period_id_fkey";
            columns: ["period_id"];
            isOneToOne: false;
            referencedRelation: "hr_leave_allotment_periods";
            referencedColumns: ["id"];
          }
        ];
      };
      hr_whos_out_digests: {
        Row: {
          digest_date: string;
          leave_count: number;
          sent_at: string;
        };
        Insert: {
          digest_date: string;
          leave_count?: number;
          sent_at?: string;
        };
        Update: {
          leave_count?: number;
          sent_at?: string;
        };
        Relationships: [];
      };
      // Task 662 (migration 241): own contact details (self + HR managers read).
      profile_private_details: {
        Row: {
          profile_id: string;
          mobile_phone: string | null;
          secondary_email: string | null;
          birthdate: string | null;
          address: string | null;
          updated_at: string;
        };
        Insert: {
          profile_id: string;
          mobile_phone?: string | null;
          secondary_email?: string | null;
          birthdate?: string | null;
          address?: string | null;
          updated_at?: string;
        };
        Update: {
          mobile_phone?: string | null;
          secondary_email?: string | null;
          birthdate?: string | null;
          address?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      // Task 661 (migration 258, formerly 240): (leave, task/ticket) pairs the "Work to reassign" alert already reported.
      hr_leave_work_alerts: {
        Row: {
          leave_request_id: string;
          item_kind: "task" | "ticket";
          item_id: string;
          alert_kind: "ahead" | "day_of";
          sent_on: string;
        };
        Insert: {
          leave_request_id: string;
          item_kind: "task" | "ticket";
          item_id: string;
          alert_kind: "ahead" | "day_of";
          sent_on: string;
        };
        Update: {
          sent_on?: string;
        };
        Relationships: [];
      };
      customers: {
        Row: {
          id: string;
          customer_id: string;
          company_name: string;
          contact_name: string | null;
          contact_email: string | null;
          status: string;
          automation_toggle: boolean;
          llm_excluded: boolean;
          communication_tone: string;
          onboarding_status: Json;
          daily_token_budget: number | null;
          automation_paused: boolean;
          is_test: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          company_name: string;
          contact_name?: string | null;
          contact_email?: string | null;
          status?: string;
          automation_toggle?: boolean;
          llm_excluded?: boolean;
          communication_tone?: string;
          onboarding_status?: Json;
          daily_token_budget?: number | null;
          automation_paused?: boolean;
          is_test?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          company_name?: string;
          contact_name?: string | null;
          contact_email?: string | null;
          status?: string;
          automation_toggle?: boolean;
          llm_excluded?: boolean;
          communication_tone?: string;
          onboarding_status?: Json;
          daily_token_budget?: number | null;
          automation_paused?: boolean;
          is_test?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      customer_products: {
        Row: {
          id: string;
          customer_id: string;
          product_name: string;
          product_instance_id: string | null;
          classification: string | null;
          classifications: string[];
          status: string;
          onboarding_complete: boolean;
          onboarding_data: Json;
          completed_percentage: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          product_name: string;
          product_instance_id?: string | null;
          classification?: string | null;
          classifications?: string[];
          status?: string;
          onboarding_complete?: boolean;
          onboarding_data?: Json;
          completed_percentage?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          product_name?: string;
          product_instance_id?: string | null;
          classification?: string | null;
          classifications?: string[];
          status?: string;
          onboarding_complete?: boolean;
          onboarding_data?: Json;
          completed_percentage?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_products_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      profiles: {
        Row: {
          id: string;
          role: "admin" | "hr" | "pm" | "developer" | "client" | "super_admin" | "marketing";
          full_name: string | null;
          avatar_url: string | null;
          customer_id: string | null;
          department_id: string | null;
          is_test_user: boolean;
          otp_failed_attempts: number;
          otp_locked_until: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          role: "admin" | "hr" | "pm" | "developer" | "client" | "super_admin" | "marketing";
          full_name?: string | null;
          avatar_url?: string | null;
          customer_id?: string | null;
          department_id?: string | null;
          is_test_user?: boolean;
          otp_failed_attempts?: number;
          otp_locked_until?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          role?: "admin" | "hr" | "pm" | "developer" | "client" | "super_admin" | "marketing";
          full_name?: string | null;
          avatar_url?: string | null;
          customer_id?: string | null;
          department_id?: string | null;
          is_test_user?: boolean;
          otp_failed_attempts?: number;
          otp_locked_until?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "profiles_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          }
        ];
      };
      departments: {
        Row: {
          id: string;
          name: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      wiki_pages: {
        Row: {
          id: string;
          product: "PipelineForge" | "PublishForge" | "CiteForge" | "StackShift I" | "StackShift II" | "Citation Grader";
          parent_id: string | null;
          title: string;
          content_html: string;
          status: "draft" | "published" | "archived";
          sort_order: number;
          version: number;
          revision: number;
          tags: string[];
          created_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product: "PipelineForge" | "PublishForge" | "CiteForge" | "StackShift I" | "StackShift II" | "Citation Grader";
          parent_id?: string | null;
          title: string;
          content_html?: string;
          status?: "draft" | "published" | "archived";
          sort_order?: number;
          version?: number;
          revision?: number;
          tags?: string[];
          created_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          product?: "PipelineForge" | "PublishForge" | "CiteForge" | "StackShift I" | "StackShift II" | "Citation Grader";
          parent_id?: string | null;
          title?: string;
          content_html?: string;
          status?: "draft" | "published" | "archived";
          sort_order?: number;
          version?: number;
          revision?: number;
          tags?: string[];
          created_by?: string | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "wiki_pages_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "wiki_pages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "wiki_pages_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "wiki_pages_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      wiki_page_versions: {
        Row: {
          id: string;
          page_id: string;
          version: number;
          title: string;
          content_html: string;
          edited_by: string | null;
          created_at: string;
          revision: number | null;
          kind: "save" | "publish" | "restore";
          tags: string[];
          status: "draft" | "published" | "archived" | null;
          restored_from: string | null;
        };
        Insert: {
          id?: string;
          page_id: string;
          version: number;
          title: string;
          content_html: string;
          edited_by?: string | null;
          created_at?: string;
          revision?: number | null;
          kind?: "save" | "publish" | "restore";
          tags?: string[];
          status?: "draft" | "published" | "archived" | null;
          restored_from?: string | null;
        };
        Update: {
          id?: string;
          page_id?: string;
          version?: number;
          title?: string;
          content_html?: string;
          edited_by?: string | null;
          created_at?: string;
          revision?: number | null;
          kind?: "save" | "publish" | "restore";
          tags?: string[];
          status?: "draft" | "published" | "archived" | null;
          restored_from?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "wiki_page_versions_page_id_fkey";
            columns: ["page_id"];
            isOneToOne: false;
            referencedRelation: "wiki_pages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "wiki_page_versions_restored_from_fkey";
            columns: ["restored_from"];
            isOneToOne: false;
            referencedRelation: "wiki_page_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "wiki_page_versions_edited_by_fkey";
            columns: ["edited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      wiki_page_drafts: {
        Row: {
          page_id: string;
          user_id: string;
          title: string;
          content_html: string;
          tags: string[];
          base_revision: number;
          saved_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          page_id: string;
          user_id: string;
          title: string;
          content_html?: string;
          tags?: string[];
          base_revision: number;
          saved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          page_id?: string;
          user_id?: string;
          title?: string;
          content_html?: string;
          tags?: string[];
          base_revision?: number;
          saved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "wiki_page_drafts_page_id_fkey";
            columns: ["page_id"];
            isOneToOne: false;
            referencedRelation: "wiki_pages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "wiki_page_drafts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      wiki_page_working_saves: {
        Row: {
          id: string;
          page_id: string;
          user_id: string;
          kind: "save" | "restore";
          title: string;
          content_html: string;
          tags: string[];
          base_revision: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          page_id: string;
          user_id: string;
          kind?: "save" | "restore";
          title: string;
          content_html?: string;
          tags?: string[];
          base_revision: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          page_id?: string;
          user_id?: string;
          kind?: "save" | "restore";
          title?: string;
          content_html?: string;
          tags?: string[];
          base_revision?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      projects: {
        Row: {
          id: string;
          customer_id: string;
          name: string;
          project_type: string;
          status: "active" | "on_hold" | "completed" | "archived" | "deleted";
          customer_product_id: string | null;
          description: string | null;
          created_by: string | null;
          external_project_id: string | null;
          project_id: string | null;
          sanity_project_id: string | null;
          github_repo: string | null;
          dedicated_developers: string[];
          is_test: boolean;
          dataset: string | null;
          vercel_project_id: string | null;
          start_date: string | null;
          end_date: string | null;
          percent_complete: number;
          existing_website: string | null;
          development_site: string | null;
          source_meta: Json;
          tags: string[] | null;
          owner_name: string | null;
          programme_started_at: string | null;
          kickoff_confirmed_at: string | null;
          delay_note: string | null;
          delay_note_updated_at: string | null;
          delay_note_updated_by: string | null;
          onboarding_visible_at: string | null;
          scheduled_onboarding_start_at: string | null;
          scheduled_start_phase: number | null;
          qstash_message_id: string | null;
          programme_duration_days: number;
          uses_customer_phases_engine: boolean;
          draft_skip_phase_numbers: number[];
          draft_custom_phases: Json;
          draft_default_phase_overrides: Json;
          onboarding_status: string | null;
          target_handover_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          name: string;
          project_type: string;
          status?: "active" | "on_hold" | "completed" | "archived" | "deleted";
          customer_product_id?: string | null;
          description?: string | null;
          created_by?: string | null;
          external_project_id?: string | null;
          project_id?: string | null;
          sanity_project_id?: string | null;
          github_repo?: string | null;
          dedicated_developers?: string[];
          is_test?: boolean;
          dataset?: string | null;
          vercel_project_id?: string | null;
          start_date?: string | null;
          end_date?: string | null;
          percent_complete?: number;
          existing_website?: string | null;
          development_site?: string | null;
          source_meta?: Json;
          tags?: string[] | null;
          owner_name?: string | null;
          programme_started_at?: string | null;
          kickoff_confirmed_at?: string | null;
          delay_note?: string | null;
          delay_note_updated_at?: string | null;
          delay_note_updated_by?: string | null;
          onboarding_visible_at?: string | null;
          scheduled_onboarding_start_at?: string | null;
          scheduled_start_phase?: number | null;
          qstash_message_id?: string | null;
          programme_duration_days?: number;
          uses_customer_phases_engine?: boolean;
          draft_skip_phase_numbers?: number[];
          draft_custom_phases?: Json;
          draft_default_phase_overrides?: Json;
          onboarding_status?: string | null;
          target_handover_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          name?: string;
          project_type?: string;
          status?: "active" | "on_hold" | "completed" | "archived" | "deleted";
          customer_product_id?: string | null;
          description?: string | null;
          created_by?: string | null;
          external_project_id?: string | null;
          project_id?: string | null;
          sanity_project_id?: string | null;
          github_repo?: string | null;
          dedicated_developers?: string[];
          is_test?: boolean;
          dataset?: string | null;
          vercel_project_id?: string | null;
          start_date?: string | null;
          end_date?: string | null;
          percent_complete?: number;
          existing_website?: string | null;
          development_site?: string | null;
          source_meta?: Json;
          tags?: string[] | null;
          owner_name?: string | null;
          programme_started_at?: string | null;
          kickoff_confirmed_at?: string | null;
          delay_note?: string | null;
          delay_note_updated_at?: string | null;
          delay_note_updated_by?: string | null;
          onboarding_visible_at?: string | null;
          scheduled_onboarding_start_at?: string | null;
          scheduled_start_phase?: number | null;
          qstash_message_id?: string | null;
          programme_duration_days?: number;
          uses_customer_phases_engine?: boolean;
          draft_skip_phase_numbers?: number[];
          draft_custom_phases?: Json;
          draft_default_phase_overrides?: Json;
          onboarding_status?: string | null;
          target_handover_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "projects_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "projects_customer_product_id_fkey";
            columns: ["customer_product_id"];
            isOneToOne: false;
            referencedRelation: "customer_products";
            referencedColumns: ["id"];
          }
        ];
      };
      project_members: {
        Row: {
          id: string;
          project_id: string;
          user_id: string;
          is_owner: boolean;
          added_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          user_id: string;
          is_owner?: boolean;
          added_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          user_id?: string;
          is_owner?: boolean;
          added_by?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      project_views: {
        Row: {
          user_id: string;
          project_id: string;
          last_accessed_at: string;
          access_count: number;
        };
        Insert: {
          user_id: string;
          project_id: string;
          last_accessed_at?: string;
          access_count?: number;
        };
        Update: {
          user_id?: string;
          project_id?: string;
          last_accessed_at?: string;
          access_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: "project_views_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      active_timers: {
        Row: {
          id: string;
          user_id: string;
          task_id: string | null;
          issue_id: string | null;
          project_id: string | null;
          status: string | null;
          accumulated_seconds: number;
          segment_started_at: string | null;
          break_type: string | null;
          break_started_at: string | null;
          break_duration_minutes: number | null;
          timeline: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          task_id?: string | null;
          issue_id?: string | null;
          project_id?: string | null;
          status?: string | null;
          accumulated_seconds?: number;
          segment_started_at?: string | null;
          break_type?: string | null;
          break_started_at?: string | null;
          break_duration_minutes?: number | null;
          timeline?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          task_id?: string | null;
          issue_id?: string | null;
          project_id?: string | null;
          status?: string | null;
          accumulated_seconds?: number;
          segment_started_at?: string | null;
          break_type?: string | null;
          break_started_at?: string | null;
          break_duration_minutes?: number | null;
          timeline?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "active_timers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "active_timers_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "active_timers_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "active_timers_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      phase_members: {
        Row: {
          id: string;
          project_id: string;
          phase_number: number;
          user_id: string;
          is_owner: boolean;
          added_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          phase_number: number;
          user_id: string;
          is_owner?: boolean;
          added_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          phase_number?: number;
          user_id?: string;
          is_owner?: boolean;
          added_by?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "phase_members_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "phase_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      tasklists: {
        Row: {
          id: string;
          project_id: string;
          external_id: string | null;
          name: string;
          position: number | null;
          is_default: boolean;
          milestone_id: string | null;
          day_start: number | null;
          day_end: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          external_id?: string | null;
          name: string;
          position?: number | null;
          is_default?: boolean;
          milestone_id?: string | null;
          day_start?: number | null;
          day_end?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          external_id?: string | null;
          name?: string;
          position?: number | null;
          is_default?: boolean;
          milestone_id?: string | null;
          day_start?: number | null;
          day_end?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tasklists_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasklists_milestone_id_fkey";
            columns: ["milestone_id"];
            isOneToOne: false;
            referencedRelation: "milestones";
            referencedColumns: ["id"];
          }
        ];
      };
      tickets: {
        Row: {
          id: string;
          project_id: string;
          task_id: string | null;
          external_id: string | null;
          prefix: string | null;
          title: string;
          description: string | null;
          status: string;
          severity: string | null;
          flag: string | null;
          assignee_name: string | null;
          assignee_email: string | null;
          assignee_id: string | null;
          assignees: string[] | null;
          created_by: string | null;
          due_date: string | null;
          baseline_due_date: string | null; // task 512 (migration 219)
          due_time: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
          source_meta: Record<string, unknown>;
          display_id: string | null;
          source_inbox_id: string | null;
          // Task 666 — WebriQ Helpdesk (migration 259, WRITTEN, NOT APPLIED: absent until applied).
          client_visible?: boolean;
          request_type?: "support" | "development" | "change" | null;
          origin?: "hub" | "helpdesk" | "inbox" | null;
          client_review?: "approved" | "changes" | null;
          client_review_at?: string | null;
          client_activity_at?: string | null;
          // Task 589 — generated sort ranks (migration 242); absent until it is applied.
          severity_rank?: number | null;
          status_rank?: number | null;
        };
        Insert: {
          id?: string;
          project_id: string;
          task_id?: string | null;
          external_id?: string | null;
          prefix?: string | null;
          title: string;
          description?: string | null;
          status?: string;
          severity?: string | null;
          flag?: string | null;
          assignee_name?: string | null;
          assignee_email?: string | null;
          assignee_id?: string | null;
          assignees?: string[] | null;
          created_by?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          due_time?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
          display_id?: string | null;
          source_inbox_id?: string | null;
          // Task 666 — WebriQ Helpdesk (migration 259, WRITTEN, NOT APPLIED: absent until applied).
          client_visible?: boolean;
          request_type?: "support" | "development" | "change" | null;
          origin?: "hub" | "helpdesk" | "inbox" | null;
          client_review?: "approved" | "changes" | null;
          client_review_at?: string | null;
          client_activity_at?: string | null;
          severity_rank?: never; // migration 242 (task 589): generated
          status_rank?: never;
        };
        Update: {
          id?: string;
          project_id?: string;
          task_id?: string | null;
          external_id?: string | null;
          prefix?: string | null;
          title?: string;
          description?: string | null;
          status?: string;
          severity?: string | null;
          flag?: string | null;
          assignee_name?: string | null;
          assignee_email?: string | null;
          assignee_id?: string | null;
          assignees?: string[] | null;
          created_by?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          due_time?: string | null;
          notes?: string | null;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
          display_id?: string | null;
          source_inbox_id?: string | null;
          // Task 666 — WebriQ Helpdesk (migration 259, WRITTEN, NOT APPLIED: absent until applied).
          client_visible?: boolean;
          request_type?: "support" | "development" | "change" | null;
          origin?: "hub" | "helpdesk" | "inbox" | null;
          client_review?: "approved" | "changes" | null;
          client_review_at?: string | null;
          client_activity_at?: string | null;
          severity_rank?: never; // migration 242 (task 589): generated
          status_rank?: never;
        };
        Relationships: [
          {
            foreignKeyName: "tickets_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tickets_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tickets_assignee_id_fkey";
            columns: ["assignee_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tickets_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tickets_source_inbox_id_fkey";
            columns: ["source_inbox_id"];
            isOneToOne: false;
            referencedRelation: "inbox";
            referencedColumns: ["id"];
          }
        ];
      };
      accounts: {
        Row: {
          id: string;
          external_id: string;
          account_name: string;
          email: string | null;
          website: string | null;
          phone: string | null;
          web_url: string | null;
          customer_happiness: Record<string, unknown> | null;
          zoho_crm_account_id: string | null;
          customer_id: string | null;
          match_method: string | null;
          created_time: string | null;
          source_meta: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          external_id: string;
          account_name: string;
          email?: string | null;
          website?: string | null;
          phone?: string | null;
          web_url?: string | null;
          customer_happiness?: Record<string, unknown> | null;
          zoho_crm_account_id?: string | null;
          customer_id?: string | null;
          match_method?: string | null;
          created_time?: string | null;
          source_meta?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          external_id?: string;
          account_name?: string;
          email?: string | null;
          website?: string | null;
          phone?: string | null;
          web_url?: string | null;
          customer_happiness?: Record<string, unknown> | null;
          zoho_crm_account_id?: string | null;
          customer_id?: string | null;
          match_method?: string | null;
          created_time?: string | null;
          source_meta?: Record<string, unknown>;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "accounts_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      stackshift_orders: {
        Row: {
          id: string;
          status: "pending_review" | "converted" | "dismissed";
          submitted_at: string | null;
          contact_name: string | null;
          company_name: string;
          website: string | null;
          business_email: string | null;
          billing_name: string | null;
          billing_email: string | null;
          mobile_phone: string | null;
          company_address: string | null;
          services: string[];
          mapped_classifications: string[];
          proposal_path: string | null;
          proposal_filename: string | null;
          flowforge_spec_path: string | null;
          flowforge_spec_filename: string | null;
          approved_by: string | null;
          approval_date: string | null;
          terms_accepted: boolean;
          contact_risk: "low" | "medium" | "high" | null;
          submitter_ip: string | null;
          submitter_user_agent: string | null;
          raw_payload: Json;
          dedupe_key: string | null;
          notification_sent_at: string | null;
          customer_notification_sent_at: string | null;
          customer_id: string | null;
          project_id: string | null;
          is_new_customer: boolean | null;
          review_notes: string | null;
          dismiss_reason: string | null;
          converted_by: string | null;
          converted_at: string | null;
          link_method: "created" | "linked_existing" | null;
          archived_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          status?: "pending_review" | "converted" | "dismissed";
          submitted_at?: string | null;
          contact_name?: string | null;
          company_name: string;
          website?: string | null;
          business_email?: string | null;
          billing_name?: string | null;
          billing_email?: string | null;
          mobile_phone?: string | null;
          company_address?: string | null;
          services?: string[];
          mapped_classifications?: string[];
          proposal_path?: string | null;
          proposal_filename?: string | null;
          flowforge_spec_path?: string | null;
          flowforge_spec_filename?: string | null;
          approved_by?: string | null;
          approval_date?: string | null;
          terms_accepted?: boolean;
          contact_risk?: "low" | "medium" | "high" | null;
          submitter_ip?: string | null;
          submitter_user_agent?: string | null;
          raw_payload?: Json;
          dedupe_key?: string | null;
          notification_sent_at?: string | null;
          customer_notification_sent_at?: string | null;
          customer_id?: string | null;
          project_id?: string | null;
          is_new_customer?: boolean | null;
          review_notes?: string | null;
          dismiss_reason?: string | null;
          converted_by?: string | null;
          converted_at?: string | null;
          link_method?: "created" | "linked_existing" | null;
          archived_at?: string | null;
          deleted_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          status?: "pending_review" | "converted" | "dismissed";
          submitted_at?: string | null;
          contact_name?: string | null;
          company_name?: string;
          website?: string | null;
          business_email?: string | null;
          billing_name?: string | null;
          billing_email?: string | null;
          mobile_phone?: string | null;
          company_address?: string | null;
          services?: string[];
          mapped_classifications?: string[];
          proposal_path?: string | null;
          proposal_filename?: string | null;
          flowforge_spec_path?: string | null;
          flowforge_spec_filename?: string | null;
          approved_by?: string | null;
          approval_date?: string | null;
          terms_accepted?: boolean;
          contact_risk?: "low" | "medium" | "high" | null;
          submitter_ip?: string | null;
          submitter_user_agent?: string | null;
          raw_payload?: Json;
          dedupe_key?: string | null;
          notification_sent_at?: string | null;
          customer_notification_sent_at?: string | null;
          customer_id?: string | null;
          project_id?: string | null;
          is_new_customer?: boolean | null;
          review_notes?: string | null;
          dismiss_reason?: string | null;
          converted_by?: string | null;
          converted_at?: string | null;
          link_method?: "created" | "linked_existing" | null;
          archived_at?: string | null;
          deleted_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stackshift_orders_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "stackshift_orders_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      contacts: {
        Row: {
          id: string;
          customer_id: string | null;
          external_id: string | null;
          external_account_id: string | null;
          first_name: string | null;
          last_name: string | null;
          full_name: string | null;
          email: string | null;
          secondary_email: string | null;
          phone: string | null;
          mobile: string | null;
          title: string | null;
          match_method: string | null;
          is_primary: boolean;
          created_at: string;
          updated_at: string;
          source_meta: Record<string, unknown>;
        };
        Insert: {
          id?: string;
          customer_id?: string | null;
          external_id?: string | null;
          external_account_id?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          full_name?: string | null;
          email?: string | null;
          secondary_email?: string | null;
          phone?: string | null;
          mobile?: string | null;
          title?: string | null;
          match_method?: string | null;
          is_primary?: boolean;
          created_at?: string;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
        };
        Update: {
          id?: string;
          customer_id?: string | null;
          external_id?: string | null;
          external_account_id?: string | null;
          first_name?: string | null;
          last_name?: string | null;
          full_name?: string | null;
          email?: string | null;
          secondary_email?: string | null;
          phone?: string | null;
          mobile?: string | null;
          title?: string | null;
          match_method?: string | null;
          is_primary?: boolean;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
        };
        Relationships: [
          {
            foreignKeyName: "contacts_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      note_folders: {
        Row: {
          id: string;
          project_id: string;
          name: string;
          visibility: "private" | "public";
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          name: string;
          visibility?: "private" | "public";
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          name?: string;
          visibility?: "private" | "public";
          created_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "note_folders_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      notes: {
        Row: {
          id: string;
          project_id: string;
          folder_id: string | null;
          title: string | null;
          content: string | null;
          color: string;
          visibility: "private" | "public";
          is_pinned: boolean;
          is_archived: boolean;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          folder_id?: string | null;
          title?: string | null;
          content?: string | null;
          color?: string;
          visibility?: "private" | "public";
          is_pinned?: boolean;
          is_archived?: boolean;
          created_by: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          folder_id?: string | null;
          title?: string | null;
          content?: string | null;
          color?: string;
          visibility?: "private" | "public";
          is_pinned?: boolean;
          is_archived?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notes_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notes_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "note_folders";
            referencedColumns: ["id"];
          }
        ];
      };
      note_collaborators: {
        Row: {
          id: string;
          note_id: string;
          user_id: string;
          permission: "view" | "edit";
          added_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          note_id: string;
          user_id: string;
          permission: "view" | "edit";
          added_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          note_id?: string;
          user_id?: string;
          permission?: "view" | "edit";
          added_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "note_collaborators_note_id_fkey";
            columns: ["note_id"];
            isOneToOne: false;
            referencedRelation: "notes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "note_collaborators_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      note_folder_shares: {
        Row: {
          id: string;
          folder_id: string;
          user_id: string | null;
          role: "pm" | "developer" | "admin" | "super_admin" | null;
          permission: "view" | "edit";
          added_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          folder_id: string;
          user_id?: string | null;
          role?: "pm" | "developer" | "admin" | "super_admin" | null;
          permission: "view" | "edit";
          added_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          folder_id?: string;
          user_id?: string | null;
          role?: "pm" | "developer" | "admin" | "super_admin" | null;
          permission?: "view" | "edit";
          added_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "note_folder_shares_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "note_folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "note_folder_shares_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "note_folder_shares_added_by_fkey";
            columns: ["added_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      desk_agents: {
        Row: {
          id: string;
          external_id: string;
          email: string | null;
          full_name: string | null;
          source_meta: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          external_id: string;
          email?: string | null;
          full_name?: string | null;
          source_meta?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          external_id?: string;
          email?: string | null;
          full_name?: string | null;
          source_meta?: Record<string, unknown>;
          updated_at?: string;
        };
        Relationships: [];
      };
      ticket_comments: {
        Row: {
          id: string;
          ticket_id: string;
          author_id: string | null;
          author_name: string | null;
          author_email: string | null;
          body: string;
          external_id: string | null;
          created_at: string;
          updated_at: string;
          source_meta: Record<string, unknown>;
          visibility?: "internal" | "client"; // Task 666 (migration 259)
        };
        Insert: {
          id?: string;
          ticket_id: string;
          author_id?: string | null;
          author_name?: string | null;
          author_email?: string | null;
          body: string;
          external_id?: string | null;
          created_at?: string;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
          visibility?: "internal" | "client"; // Task 666 (migration 259)
        };
        Update: {
          id?: string;
          ticket_id?: string;
          author_id?: string | null;
          author_name?: string | null;
          author_email?: string | null;
          body?: string;
          external_id?: string | null;
          updated_at?: string;
          source_meta?: Record<string, unknown>;
          visibility?: "internal" | "client"; // Task 666 (migration 259)
        };
        Relationships: [
          {
            foreignKeyName: "ticket_comments_ticket_id_fkey";
            columns: ["ticket_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["id"];
          }
        ];
      };
      tasks: {
        Row: {
          id: string;
          project_id: string;
          inbox_id: string | null;
          parent_task_id: string | null;
          phase_id: string | null;
          deliverable_id: string | null;
          external_id: string | null;
          title: string;
          description: string | null;
          task_type: string | null;
          priority: "low" | "normal" | "high" | "critical";
          status: string;
          assignees: string[] | null;
          due_date: string | null;
          baseline_due_date: string | null; // task 512 (migration 219)
          risk_level: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null; // task 524 (migration 228)
          risk_raised_at: string | null;
          start_date: string | null;
          due_time: string | null;
          start_time: string | null;
          notes: string | null;
          estimate_hours: number | null;
          labels: string[] | null;
          position: number | null;
          classification_id: string | null;
          github_pr_url: string | null;
          preview_url: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
          completion_percentage: number;
          is_completed: boolean;
          depth: number;
          completed_on: string | null;
          source_meta: Record<string, unknown>;
          display_id: string | null;
          kind: "task" | "checklist";
          checklist_key: string | null;
          // Task 589 — generated sort ranks (migration 242); absent until it is applied.
          priority_rank?: number | null;
          status_rank?: number | null;
        };
        Insert: {
          id?: string;
          project_id: string;
          inbox_id?: string | null;
          parent_task_id?: string | null;
          phase_id?: string | null;
          deliverable_id?: string | null;
          external_id?: string | null;
          title: string;
          description?: string | null;
          task_type?: string | null;
          priority?: "low" | "normal" | "high" | "critical";
          status?: string;
          assignees?: string[] | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          risk_level?: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null;
          risk_raised_at?: string | null;
          start_date?: string | null;
          due_time?: string | null;
          start_time?: string | null;
          notes?: string | null;
          estimate_hours?: number | null;
          labels?: string[] | null;
          position?: number | null;
          classification_id?: string | null;
          github_pr_url?: string | null;
          preview_url?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
          completion_percentage?: number;
          is_completed?: boolean;
          depth?: number;
          completed_on?: string | null;
          source_meta?: Record<string, unknown>;
          display_id?: string | null;
          kind?: "task" | "checklist";
          checklist_key?: string | null;
          priority_rank?: never; // migration 242 (task 589): generated
          status_rank?: never;
        };
        Update: {
          id?: string;
          project_id?: string;
          inbox_id?: string | null;
          parent_task_id?: string | null;
          phase_id?: string | null;
          deliverable_id?: string | null;
          external_id?: string | null;
          title?: string;
          description?: string | null;
          task_type?: string | null;
          priority?: "low" | "normal" | "high" | "critical";
          status?: string;
          assignees?: string[] | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          risk_level?: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null;
          risk_raised_at?: string | null;
          start_date?: string | null;
          due_time?: string | null;
          start_time?: string | null;
          notes?: string | null;
          estimate_hours?: number | null;
          labels?: string[] | null;
          position?: number | null;
          classification_id?: string | null;
          github_pr_url?: string | null;
          preview_url?: string | null;
          created_by?: string | null;
          updated_at?: string;
          completion_percentage?: number;
          is_completed?: boolean;
          depth?: number;
          completed_on?: string | null;
          source_meta?: Record<string, unknown>;
          display_id?: string | null;
          kind?: "task" | "checklist";
          checklist_key?: string | null;
          priority_rank?: never; // migration 242 (task 589): generated
          status_rank?: never;
        };
        Relationships: [
          {
            foreignKeyName: "tasks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_inbox_id_fkey";
            columns: ["inbox_id"];
            isOneToOne: false;
            referencedRelation: "inbox";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: false;
            referencedRelation: "project_phases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_deliverable_id_fkey";
            columns: ["deliverable_id"];
            isOneToOne: false;
            referencedRelation: "project_deliverables";
            referencedColumns: ["id"];
          }
        ];
      };
      milestones: {
        Row: {
          id: string;
          project_id: string;
          external_id: string | null;
          name: string;
          description: string | null;
          start_date: string | null;
          due_date: string | null;
          status: "planned" | "active" | "completed";
          position: number | null;
          day_start: number | null;
          day_end: number | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          external_id?: string | null;
          name: string;
          description?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          status?: "planned" | "active" | "completed";
          position?: number | null;
          day_start?: number | null;
          day_end?: number | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          external_id?: string | null;
          name?: string;
          description?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          status?: "planned" | "active" | "completed";
          position?: number | null;
          day_start?: number | null;
          day_end?: number | null;
          created_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "milestones_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      // Task 427/429 — the unified phase/deliverable tables (milestones/tasklists renamed in place; the old names are now
      // compat VIEWS whose Row types above stay valid for legacy code). `source` says who owns a row: 'programme' rows are
      // writable only by admin/super_admin/marketing (RLS), 'manual'/'zoho_import' by admin/super_admin/pm.
      project_phases: {
        Row: {
          id: string;
          project_id: string;
          external_id: string | null;
          name: string;
          description: string | null;
          start_date: string | null;
          due_date: string | null;
          baseline_due_date: string | null; // task 512 (migration 219)
          status: "planned" | "active" | "completed" | "skipped" | "bypassed";
          position: number | null;
          day_start: number | null;
          day_end: number | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
          phase_number: number | null;
          owner_label: string | null;
          actual_start_date: string | null;
          actual_completed_date: string | null;
          source: "manual" | "programme" | "zoho_import";
        };
        Insert: {
          id?: string;
          project_id: string;
          external_id?: string | null;
          name: string;
          description?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          status?: "planned" | "active" | "completed" | "skipped" | "bypassed";
          position?: number | null;
          day_start?: number | null;
          day_end?: number | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
          phase_number?: number | null;
          owner_label?: string | null;
          actual_start_date?: string | null;
          actual_completed_date?: string | null;
          source?: "manual" | "programme" | "zoho_import";
        };
        Update: {
          id?: string;
          project_id?: string;
          external_id?: string | null;
          name?: string;
          description?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          status?: "planned" | "active" | "completed" | "skipped" | "bypassed";
          position?: number | null;
          day_start?: number | null;
          day_end?: number | null;
          created_by?: string | null;
          updated_at?: string;
          phase_number?: number | null;
          owner_label?: string | null;
          actual_start_date?: string | null;
          actual_completed_date?: string | null;
          source?: "manual" | "programme" | "zoho_import";
        };
        Relationships: [
          {
            foreignKeyName: "project_phases_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      project_deliverables: {
        Row: {
          id: string;
          project_id: string;
          external_id: string | null;
          name: string;
          position: number | null;
          is_default: boolean | null;
          phase_id: string | null;
          day_start: number | null;
          day_end: number | null;
          created_at: string;
          updated_at: string;
          deliverable_key: string | null;
          description: string | null;
          owner_label: string | null;
          start_date: string | null;
          due_date: string | null;
          baseline_due_date: string | null;
          status: "pending" | "in_progress" | "done";
          completed_at: string | null;
          source: "manual" | "programme" | "zoho_import";
        };
        Insert: {
          id?: string;
          project_id: string;
          external_id?: string | null;
          name: string;
          position?: number | null;
          is_default?: boolean | null;
          phase_id?: string | null;
          day_start?: number | null;
          day_end?: number | null;
          created_at?: string;
          updated_at?: string;
          deliverable_key?: string | null;
          description?: string | null;
          owner_label?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          status?: "pending" | "in_progress" | "done";
          completed_at?: string | null;
          source?: "manual" | "programme" | "zoho_import";
        };
        Update: {
          id?: string;
          project_id?: string;
          external_id?: string | null;
          name?: string;
          position?: number | null;
          is_default?: boolean | null;
          phase_id?: string | null;
          day_start?: number | null;
          day_end?: number | null;
          updated_at?: string;
          deliverable_key?: string | null;
          description?: string | null;
          owner_label?: string | null;
          start_date?: string | null;
          due_date?: string | null;
          baseline_due_date?: string | null;
          status?: "pending" | "in_progress" | "done";
          completed_at?: string | null;
          source?: "manual" | "programme" | "zoho_import";
        };
        Relationships: [
          {
            foreignKeyName: "project_deliverables_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_deliverables_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: false;
            referencedRelation: "project_phases";
            referencedColumns: ["id"];
          }
        ];
      };
      phase_programme_state: {
        Row: {
          phase_id: string;
          wizard_data: Json;
          is_manual_override: boolean;
          override_note: string | null;
          delay_note: string | null;
          delay_note_updated_at: string | null;
          delay_note_updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          phase_id: string;
          wizard_data?: Json;
          is_manual_override?: boolean;
          override_note?: string | null;
          delay_note?: string | null;
          delay_note_updated_at?: string | null;
          delay_note_updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          phase_id?: string;
          wizard_data?: Json;
          is_manual_override?: boolean;
          override_note?: string | null;
          delay_note?: string | null;
          delay_note_updated_at?: string | null;
          delay_note_updated_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "phase_programme_state_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: true;
            referencedRelation: "project_phases";
            referencedColumns: ["id"];
          }
        ];
      };
      task_comments: {
        Row: {
          id: string;
          task_id: string;
          author_id: string | null;
          author_name: string | null;
          author_email: string | null;
          external_id: string | null;
          body: string;
          created_at: string;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          task_id: string;
          author_id?: string | null;
          author_name?: string | null;
          author_email?: string | null;
          external_id?: string | null;
          body: string;
          created_at?: string;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          task_id?: string;
          author_id?: string | null;
          author_name?: string | null;
          author_email?: string | null;
          external_id?: string | null;
          body?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "task_comments_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          }
        ];
      };
      attachments: {
        Row: {
          id: string;
          entity_type: string;
          entity_id: string;
          storage_path: string;
          filename: string;
          size: number | null;
          uploaded_by: string | null;
          external_id: string | null;
          source_url: string | null;
          cid: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          entity_type: string;
          entity_id: string;
          storage_path: string;
          filename: string;
          size?: number | null;
          uploaded_by?: string | null;
          external_id?: string | null;
          source_url?: string | null;
          cid?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          entity_type?: string;
          entity_id?: string;
          storage_path?: string;
          filename?: string;
          size?: number | null;
          uploaded_by?: string | null;
          external_id?: string | null;
          source_url?: string | null;
          cid?: string | null;
        };
        Relationships: [];
      };
      timer_breaks: {
        Row: {
          id: string;
          user_id: string;
          break_type: string;
          planned_minutes: number;
          started_at: string;
          ended_at: string | null;
          end_reason: string | null;
          task_id: string | null;
          issue_id: string | null;
          project_id: string | null;
          time_log_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          break_type: string;
          planned_minutes: number;
          started_at: string;
          ended_at?: string | null;
          end_reason?: string | null;
          task_id?: string | null;
          issue_id?: string | null;
          project_id?: string | null;
          time_log_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          break_type?: string;
          planned_minutes?: number;
          started_at?: string;
          ended_at?: string | null;
          end_reason?: string | null;
          task_id?: string | null;
          issue_id?: string | null;
          project_id?: string | null;
          time_log_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "timer_breaks_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "timer_breaks_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "timer_breaks_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "timer_breaks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "timer_breaks_time_log_id_fkey";
            columns: ["time_log_id"];
            isOneToOne: false;
            referencedRelation: "time_logs";
            referencedColumns: ["id"];
          },
        ];
      };
      time_logs: {
        Row: {
          id: string;
          task_id: string | null;
          issue_id: string | null;
          project_id: string;
          employee_id: string | null;
          date_logged: string;
          hours: number;
          billable: boolean;
          note: string | null;
          log_title: string | null;
          source: "timer" | "manual";
          timesheet_id: string | null;
          external_id: string | null;
          owner_name: string | null;
          owner_email: string | null;
          start_time: string | null;
          end_time: string | null;
          timeline: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          task_id?: string | null;
          issue_id?: string | null;
          project_id: string;
          employee_id?: string | null;
          date_logged: string;
          hours: number;
          billable?: boolean;
          note?: string | null;
          log_title?: string | null;
          source?: "timer" | "manual";
          timesheet_id?: string | null;
          external_id?: string | null;
          owner_name?: string | null;
          owner_email?: string | null;
          start_time?: string | null;
          end_time?: string | null;
          timeline?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          task_id?: string | null;
          issue_id?: string | null;
          project_id?: string;
          employee_id?: string | null;
          date_logged?: string;
          hours?: number;
          billable?: boolean;
          note?: string | null;
          log_title?: string | null;
          source?: "timer" | "manual";
          timesheet_id?: string | null;
          external_id?: string | null;
          owner_name?: string | null;
          owner_email?: string | null;
          start_time?: string | null;
          end_time?: string | null;
          timeline?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "time_logs_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "time_logs_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "tickets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "time_logs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      inbox: {
        Row: {
          id: string;
          ticket_number: number;
          ticket_id: string;
          customer_id: string | null;
          customer_product_id: string | null;
          subject: string;
          channel: "portal" | "email" | "manual" | "api" | "stackshift";
          priority: "low" | "normal" | "high" | "critical";
          status: "open" | "on_hold" | "escalated" | "closed";
          requester_email: string | null;
          requester_profile_id: string | null;
          sla_due_at: string | null;
          first_response_at: string | null;
          risk_level: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null; // task 524 (migration 228)
          risk_raised_at: string | null;
          hold_reason: string | null;
          hold_note: string | null;
          hold_since: string | null;
          not_a_ticket_kind: string | null;
          not_a_ticket_source: string | null;
          not_a_ticket_by: string | null;
          not_a_ticket_at: string | null;
          resolved_at: string | null;
          classification_id: string | null;
          external_id: string | null;
          external_ref: string | null;
          stackshift_site: string | null;
          stackshift_actor_ref: string | null;
          desk_ticket_id: string | null;
          external_contact_id: string | null;
          external_account_id: string | null;
          match_method: "contact" | "account_name" | null;
          source_meta: Record<string, unknown>;
          zoho_mail_thread_id: string | null;
          customer_view_password_hash: string | null;
          customer_view_password_set_at: string | null;
          customer_view_failed_attempts: number;
          customer_view_locked_until: string | null;
          customer_notified_at: string | null;
          deleted_at: string | null; // task 489 (migration 185)
          deleted_by: string | null;
          unread_count: number; // task 490 (migration 186)
          last_client_message_at: string | null;
          seen_at: string | null;
          seen_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          ticket_number?: number;
          ticket_id?: string;
          customer_id?: string | null;
          customer_product_id?: string | null;
          subject: string;
          channel: "portal" | "email" | "manual" | "api" | "stackshift";
          priority?: "low" | "normal" | "high" | "critical";
          status?: "open" | "on_hold" | "escalated" | "closed";
          requester_email?: string | null;
          requester_profile_id?: string | null;
          sla_due_at?: string | null;
          first_response_at?: string | null;
          risk_level?: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null;
          risk_raised_at?: string | null;
          hold_reason?: string | null;
          hold_note?: string | null;
          hold_since?: string | null;
          not_a_ticket_kind?: string | null;
          not_a_ticket_source?: string | null;
          not_a_ticket_by?: string | null;
          not_a_ticket_at?: string | null;
          resolved_at?: string | null;
          classification_id?: string | null;
          external_id?: string | null;
          external_ref?: string | null;
          stackshift_site?: string | null;
          stackshift_actor_ref?: string | null;
          desk_ticket_id?: string | null;
          external_contact_id?: string | null;
          external_account_id?: string | null;
          match_method?: "contact" | "account_name" | null;
          source_meta?: Record<string, unknown>;
          zoho_mail_thread_id?: string | null;
          customer_view_password_hash?: string | null;
          customer_view_password_set_at?: string | null;
          customer_view_failed_attempts?: number;
          customer_view_locked_until?: string | null;
          customer_notified_at?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          unread_count?: number;
          last_client_message_at?: string | null;
          seen_at?: string | null;
          seen_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          ticket_number?: number;
          ticket_id?: string;
          customer_id?: string | null;
          customer_product_id?: string | null;
          subject?: string;
          channel?: "portal" | "email" | "manual" | "api" | "stackshift";
          priority?: "low" | "normal" | "high" | "critical";
          status?: "open" | "on_hold" | "escalated" | "closed";
          requester_email?: string | null;
          requester_profile_id?: string | null;
          sla_due_at?: string | null;
          first_response_at?: string | null;
          risk_level?: "stale" | "high_risk" | "critical" | "overdue" | "all_hands" | null;
          risk_raised_at?: string | null;
          hold_reason?: string | null;
          hold_note?: string | null;
          hold_since?: string | null;
          not_a_ticket_kind?: string | null;
          not_a_ticket_source?: string | null;
          not_a_ticket_by?: string | null;
          not_a_ticket_at?: string | null;
          resolved_at?: string | null;
          classification_id?: string | null;
          external_id?: string | null;
          external_ref?: string | null;
          stackshift_site?: string | null;
          stackshift_actor_ref?: string | null;
          desk_ticket_id?: string | null;
          external_contact_id?: string | null;
          external_account_id?: string | null;
          match_method?: "contact" | "account_name" | null;
          source_meta?: Record<string, unknown>;
          zoho_mail_thread_id?: string | null;
          customer_view_password_hash?: string | null;
          customer_view_password_set_at?: string | null;
          customer_view_failed_attempts?: number;
          customer_view_locked_until?: string | null;
          customer_notified_at?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          unread_count?: number;
          last_client_message_at?: string | null;
          seen_at?: string | null;
          seen_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inbox_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      email_poll_cursor: {
        Row: {
          id: string;
          last_received_time: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          last_received_time?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          last_received_time?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      inbox_messages: {
        Row: {
          id: string;
          inbox_id: string;
          author_type: "client" | "staff" | "system" | "llm_draft";
          author_id: string | null;
          body: string;
          email_message_id: string | null;
          visibility: "public" | "internal";
          external_id: string | null;
          external_ref: string | null;
          source_meta: Record<string, unknown>;
          created_at: string;
          deleted_at: string | null; // task 497 (migration 190)
          deleted_by: string | null;
        };
        Insert: {
          id?: string;
          inbox_id: string;
          author_type: "client" | "staff" | "system" | "llm_draft";
          author_id?: string | null;
          body: string;
          email_message_id?: string | null;
          visibility?: "public" | "internal";
          external_id?: string | null;
          external_ref?: string | null;
          source_meta?: Record<string, unknown>;
          created_at?: string;
          deleted_at?: string | null;
          deleted_by?: string | null;
        };
        Update: {
          id?: string;
          inbox_id?: string;
          author_type?: "client" | "staff" | "system" | "llm_draft";
          author_id?: string | null;
          body?: string;
          email_message_id?: string | null;
          visibility?: "public" | "internal";
          external_id?: string | null;
          external_ref?: string | null;
          source_meta?: Record<string, unknown>;
          deleted_at?: string | null;
          deleted_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "inbox_messages_inbox_id_fkey";
            columns: ["inbox_id"];
            isOneToOne: false;
            referencedRelation: "inbox";
            referencedColumns: ["id"];
          }
        ];
      };
      event_bus: {
        Row: {
          id: number;
          event_type: string;
          entity_type: string;
          entity_id: string;
          payload: Json | null;
          status: "pending" | "processing" | "done" | "failed";
          attempts: number;
          available_at: string;
          created_at: string;
        };
        Insert: {
          event_type: string;
          entity_type: string;
          entity_id: string;
          payload?: Json | null;
          status?: "pending" | "processing" | "done" | "failed";
          attempts?: number;
          available_at?: string;
          created_at?: string;
        };
        Update: {
          event_type?: string;
          entity_type?: string;
          entity_id?: string;
          payload?: Json | null;
          status?: "pending" | "processing" | "done" | "failed";
          attempts?: number;
          available_at?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          recipient_id: string;
          actor_id: string | null;
          event_type: string;
          title: string;
          body: string;
          link: string | null;
          read_at: string | null;
          channels_sent: string[] | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id: string;
          actor_id?: string | null;
          event_type: string;
          title: string;
          body: string;
          link?: string | null;
          read_at?: string | null;
          channels_sent?: string[] | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          recipient_id?: string;
          actor_id?: string | null;
          event_type?: string;
          title?: string;
          body?: string;
          link?: string | null;
          read_at?: string | null;
          channels_sent?: string[] | null;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey";
            columns: ["recipient_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      notification_preferences: {
        Row: {
          profile_id: string;
          event_type: string;
          in_app: boolean;
          push: boolean;
          email: boolean;
        };
        Insert: {
          profile_id: string;
          event_type: string;
          in_app?: boolean;
          push?: boolean;
          email?: boolean;
        };
        Update: {
          profile_id?: string;
          event_type?: string;
          in_app?: boolean;
          push?: boolean;
          email?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "notification_preferences_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      push_subscriptions: {
        Row: {
          id: string;
          profile_id: string;
          endpoint: string;
          keys: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          endpoint: string;
          keys: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          endpoint?: string;
          keys?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_profile_id_fkey";
            columns: ["profile_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          before: Json | null;
          after: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          before?: Json | null;
          after?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string;
          before?: Json | null;
          after?: Json | null;
        };
        Relationships: [];
      };
      customer_assets: {
        Row: {
          id: string;
          customer_id: string;
          type: "file" | "link" | "credential";
          label: string;
          value: string | null;
          masked: boolean;
          fields: Json | null;
          allowed_roles: string[] | null;
          allowed_user_ids: string[] | null;
          file_path: string | null;
          file_name: string | null;
          file_size: number | null;
          file_mime_type: string | null;
          phase_number: number | null;
          project_id: string | null;
          folder_id: string | null;
          source_asset_id: string | null;
          uploaded_by: string | null;
          external_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          type: "file" | "link" | "credential";
          label: string;
          value?: string | null;
          masked?: boolean;
          fields?: Json | null;
          allowed_roles?: string[] | null;
          allowed_user_ids?: string[] | null;
          file_path?: string | null;
          file_name?: string | null;
          file_size?: number | null;
          file_mime_type?: string | null;
          phase_number?: number | null;
          project_id?: string | null;
          folder_id?: string | null;
          source_asset_id?: string | null;
          uploaded_by?: string | null;
          external_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          type?: "file" | "link" | "credential";
          label?: string;
          value?: string | null;
          masked?: boolean;
          fields?: Json | null;
          allowed_roles?: string[] | null;
          allowed_user_ids?: string[] | null;
          file_path?: string | null;
          file_name?: string | null;
          file_size?: number | null;
          file_mime_type?: string | null;
          phase_number?: number | null;
          project_id?: string | null;
          folder_id?: string | null;
          source_asset_id?: string | null;
          uploaded_by?: string | null;
          external_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_assets_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "customer_assets_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_assets_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "customer_asset_folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_assets_source_asset_id_fkey";
            columns: ["source_asset_id"];
            isOneToOne: false;
            referencedRelation: "customer_assets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_assets_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          }
        ];
      };
      customer_asset_folders: {
        Row: {
          id: string;
          customer_id: string;
          project_id: string | null;
          phase_number: number | null;
          parent_folder_id: string | null;
          name: string;
          is_system: boolean;
          allowed_roles: string[] | null;
          allowed_user_ids: string[] | null;
          external_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          project_id?: string | null;
          phase_number?: number | null;
          parent_folder_id?: string | null;
          name: string;
          is_system?: boolean;
          allowed_roles?: string[] | null;
          allowed_user_ids?: string[] | null;
          external_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          project_id?: string | null;
          phase_number?: number | null;
          parent_folder_id?: string | null;
          name?: string;
          is_system?: boolean;
          allowed_roles?: string[] | null;
          allowed_user_ids?: string[] | null;
          external_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_asset_folders_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "customer_asset_folders_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_asset_folders_parent_folder_id_fkey";
            columns: ["parent_folder_id"];
            isOneToOne: false;
            referencedRelation: "customer_asset_folders";
            referencedColumns: ["id"];
          }
        ];
      };
      customer_phases: {
        Row: {
          id: string;
          customer_id: string;
          project_id: string;
          phase_number: number;
          status: string;
          actual_start_date: string | null;
          actual_completed_date: string | null;
          is_manual_override: boolean;
          override_note: string | null;
          delay_note: string | null;
          wizard_data: Json;
          custom_name: string | null;
          day_start_override: number | null;
          day_end_override: number | null;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          project_id: string;
          phase_number: number;
          status?: string;
          actual_start_date?: string | null;
          actual_completed_date?: string | null;
          is_manual_override?: boolean;
          override_note?: string | null;
          delay_note?: string | null;
          wizard_data?: Json;
          custom_name?: string | null;
          day_start_override?: number | null;
          day_end_override?: number | null;
          sort_order: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          project_id?: string;
          phase_number?: number;
          status?: string;
          actual_start_date?: string | null;
          actual_completed_date?: string | null;
          is_manual_override?: boolean;
          override_note?: string | null;
          delay_note?: string | null;
          wizard_data?: Json;
          custom_name?: string | null;
          day_start_override?: number | null;
          day_end_override?: number | null;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_phases_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "customer_phases_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      customer_deliverables: {
        Row: {
          id: string;
          customer_id: string;
          project_id: string;
          phase_number: number;
          deliverable_key: string;
          status: string;
          completed_at: string | null;
          day_start_override: number | null;
          day_end_override: number | null;
          custom_name: string | null;
          custom_description: string | null;
          custom_owner: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          project_id: string;
          phase_number: number;
          deliverable_key: string;
          status?: string;
          completed_at?: string | null;
          day_start_override?: number | null;
          day_end_override?: number | null;
          custom_name?: string | null;
          custom_description?: string | null;
          custom_owner?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          project_id?: string;
          phase_number?: number;
          deliverable_key?: string;
          status?: string;
          completed_at?: string | null;
          day_start_override?: number | null;
          day_end_override?: number | null;
          custom_name?: string | null;
          custom_description?: string | null;
          custom_owner?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_deliverables_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "customer_deliverables_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      programme_notifications: {
        Row: {
          id: string;
          customer_id: string;
          project_id: string;
          notification_key: string;
          sent_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          project_id: string;
          notification_key: string;
          sent_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          project_id?: string;
          notification_key?: string;
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "programme_notifications_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "programme_notifications_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      onboarding_internal_deliverables: {
        Row: {
          id: string;
          project_id: string;
          deliverable_key: string;
          status: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          deliverable_key: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          deliverable_key?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_internal_deliverables_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          }
        ];
      };
      classification_records: {
        Row: {
          id: string;
          customer_id: string;
          zoho_ticket_id: string | null;
          zoho_task_id: string | null;
          source: string;
          title: string;
          description: string | null;
          task_type: string | null;
          priority: string | null;
          llm_eligible: string;
          confidence_score: number | null;
          model_used: string | null;
          input_tokens: number | null;
          output_tokens: number | null;
          raw_response: Json | null;
          sub_tasks: Json | null;
          status: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          zoho_ticket_id?: string | null;
          zoho_task_id?: string | null;
          source: string;
          title: string;
          description?: string | null;
          task_type?: string | null;
          priority?: string | null;
          llm_eligible?: string;
          confidence_score?: number | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          raw_response?: Json | null;
          sub_tasks?: Json | null;
          status?: string;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          zoho_ticket_id?: string | null;
          zoho_task_id?: string | null;
          source?: string;
          title?: string;
          description?: string | null;
          task_type?: string | null;
          priority?: string | null;
          llm_eligible?: string;
          confidence_score?: number | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          raw_response?: Json | null;
          sub_tasks?: Json | null;
          status?: string;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "classification_records_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      requirements_assessments: {
        Row: {
          id: string;
          classification_id: string;
          customer_id: string;
          subtasks: Json;
          overall_status: string;
          clarification_draft: Json | null;
          confidence_to_proceed: number | null;
          raw_response: Json | null;
          model_used: string | null;
          input_tokens: number | null;
          output_tokens: number | null;
          assessment_version: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          classification_id: string;
          customer_id: string;
          subtasks?: Json;
          overall_status: string;
          clarification_draft?: Json | null;
          confidence_to_proceed?: number | null;
          raw_response?: Json | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          assessment_version?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          classification_id?: string;
          customer_id?: string;
          subtasks?: Json;
          overall_status?: string;
          clarification_draft?: Json | null;
          confidence_to_proceed?: number | null;
          raw_response?: Json | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          assessment_version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "requirements_assessments_classification_id_fkey";
            columns: ["classification_id"];
            isOneToOne: false;
            referencedRelation: "classification_records";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirements_assessments_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      implementation_plans: {
        Row: {
          id: string;
          assessment_id: string;
          customer_id: string;
          steps: Json;
          affected_files: Json;
          apis_involved: Json;
          playbooks_used: Json;
          confidence_score: number | null;
          risk_flags: Json;
          status: string;
          rejection_reason: string | null;
          rejected_by: string | null;
          approved_by: string | null;
          model_used: string | null;
          input_tokens: number | null;
          output_tokens: number | null;
          created_at: string;
          updated_at: string;
          zoho_task_id: string | null;
          direct_zoho_edit: boolean;
        };
        Insert: {
          id?: string;
          assessment_id: string;
          customer_id: string;
          steps?: Json;
          affected_files?: Json;
          apis_involved?: Json;
          playbooks_used?: Json;
          confidence_score?: number | null;
          risk_flags?: Json;
          status?: string;
          rejection_reason?: string | null;
          rejected_by?: string | null;
          approved_by?: string | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          created_at?: string;
          updated_at?: string;
          zoho_task_id?: string | null;
          direct_zoho_edit?: boolean;
        };
        Update: {
          id?: string;
          assessment_id?: string;
          customer_id?: string;
          steps?: Json;
          affected_files?: Json;
          apis_involved?: Json;
          playbooks_used?: Json;
          confidence_score?: number | null;
          risk_flags?: Json;
          status?: string;
          rejection_reason?: string | null;
          rejected_by?: string | null;
          approved_by?: string | null;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          updated_at?: string;
          zoho_task_id?: string | null;
          direct_zoho_edit?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "implementation_plans_assessment_id_fkey";
            columns: ["assessment_id"];
            isOneToOne: false;
            referencedRelation: "requirements_assessments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "implementation_plans_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      execution_records: {
        Row: {
          id: string;
          plan_id: string;
          customer_id: string;
          status: string;
          outcome: string | null;
          outputs: Json;
          pre_action_states: Json;
          post_action_states: Json;
          what_was_done: string | null;
          what_was_skipped: string | null;
          github_pr_url: string | null;
          preview_url: string | null;
          health_check_status: string | null;
          health_check_url: string | null;
          error_message: string | null;
          failure_count: number;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          plan_id: string;
          customer_id: string;
          status?: string;
          outcome?: string | null;
          outputs?: Json;
          pre_action_states?: Json;
          post_action_states?: Json;
          what_was_done?: string | null;
          what_was_skipped?: string | null;
          github_pr_url?: string | null;
          preview_url?: string | null;
          health_check_status?: string | null;
          health_check_url?: string | null;
          error_message?: string | null;
          failure_count?: number;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          plan_id?: string;
          customer_id?: string;
          status?: string;
          outcome?: string | null;
          outputs?: Json;
          pre_action_states?: Json;
          post_action_states?: Json;
          what_was_done?: string | null;
          what_was_skipped?: string | null;
          github_pr_url?: string | null;
          preview_url?: string | null;
          health_check_status?: string | null;
          health_check_url?: string | null;
          error_message?: string | null;
          failure_count?: number;
          started_at?: string | null;
          completed_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "execution_records_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "implementation_plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "execution_records_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      reply_drafts: {
        Row: {
          id: string;
          classification_id: string;
          customer_id: string;
          execution_record_id: string | null;
          draft_content: string;
          pm_edited_content: string | null;
          pm_diff: string | null;
          status: string;
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          classification_id: string;
          customer_id: string;
          execution_record_id?: string | null;
          draft_content: string;
          pm_edited_content?: string | null;
          pm_diff?: string | null;
          status?: string;
          sent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          classification_id?: string;
          customer_id?: string;
          execution_record_id?: string | null;
          draft_content?: string;
          pm_edited_content?: string | null;
          pm_diff?: string | null;
          status?: string;
          sent_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reply_drafts_classification_id_fkey";
            columns: ["classification_id"];
            isOneToOne: false;
            referencedRelation: "classification_records";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reply_drafts_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          },
          {
            foreignKeyName: "reply_drafts_execution_record_id_fkey";
            columns: ["execution_record_id"];
            isOneToOne: false;
            referencedRelation: "execution_records";
            referencedColumns: ["id"];
          }
        ];
      };
      playbooks: {
        Row: {
          id: string;
          customer_id: string | null;
          task_type: string;
          title: string;
          content: string;
          version: number;
          status: string;
          source: string;
          embedding_summary: string | null;
          original_task_description: string | null;
          classification_applied: Json | null;
          execution_outcome: string | null;
          last_validated: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id?: string | null;
          task_type: string;
          title: string;
          content: string;
          version?: number;
          status?: string;
          source?: string;
          embedding_summary?: string | null;
          original_task_description?: string | null;
          classification_applied?: Json | null;
          execution_outcome?: string | null;
          last_validated?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string | null;
          task_type?: string;
          title?: string;
          content?: string;
          version?: number;
          status?: string;
          source?: string;
          embedding_summary?: string | null;
          original_task_description?: string | null;
          classification_applied?: Json | null;
          execution_outcome?: string | null;
          last_validated?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "playbooks_customer_id_fkey";
            columns: ["customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["customer_id"];
          }
        ];
      };
      llm_invocation_logs: {
        Row: {
          id: string;
          customer_id: string | null;
          orchestration_layer: string;
          model_used: string;
          input_tokens: number;
          output_tokens: number;
          cost_usd: number | null;
          duration_ms: number | null;
          status: string;
          error_message: string | null;
          reference_id: string | null;
          reference_type: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id?: string | null;
          orchestration_layer: string;
          model_used: string;
          input_tokens?: number;
          output_tokens?: number;
          cost_usd?: number | null;
          duration_ms?: number | null;
          status?: string;
          error_message?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string | null;
          orchestration_layer?: string;
          model_used?: string;
          input_tokens?: number;
          output_tokens?: number;
          cost_usd?: number | null;
          duration_ms?: number | null;
          status?: string;
          error_message?: string | null;
          reference_id?: string | null;
          reference_type?: string | null;
        };
        Relationships: [];
      };
      digest_logs: {
        Row: {
          id: string;
          digest_type: string;
          target_user: string | null;
          content: Json;
          model_used: string | null;
          input_tokens: number | null;
          output_tokens: number | null;
          feedback: string | null;
          feedback_at: string | null;
          digest_date: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          digest_type: string;
          target_user?: string | null;
          content: Json;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          feedback?: string | null;
          feedback_at?: string | null;
          digest_date: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          digest_type?: string;
          target_user?: string | null;
          content?: Json;
          model_used?: string | null;
          input_tokens?: number | null;
          output_tokens?: number | null;
          feedback?: string | null;
          feedback_at?: string | null;
          digest_date?: string;
        };
        Relationships: [];
      };
      llm_config: {
        Row: {
          id: string;
          orchestration_layer: string;
          provider: string;
          model_id: string;
          max_tokens: number;
          temperature: number;
          system_prompt_key: string | null;
          is_active: boolean;
          notes: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          orchestration_layer: string;
          provider?: string;
          model_id: string;
          max_tokens?: number;
          temperature?: number;
          system_prompt_key?: string | null;
          is_active?: boolean;
          notes?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          orchestration_layer?: string;
          provider?: string;
          model_id?: string;
          max_tokens?: number;
          temperature?: number;
          system_prompt_key?: string | null;
          is_active?: boolean;
          notes?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          id: string;
          user_id: string;
          role: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          role: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          role?: string;
        };
        Relationships: [];
      };
      hub_users: {
        Row: {
          id: string;
          email: string;
          first_name: string | null;
          last_name: string | null;
          role: string | null;
          external_id: string | null;
          status: string;
          is_invited: boolean;
          last_active_at: string | null;
          joined_at: string | null;
          cost_rate_per_hour: number;
          source_meta: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          first_name?: string | null;
          last_name?: string | null;
          role?: string | null;
          external_id?: string | null;
          status?: string;
          is_invited?: boolean;
          last_active_at?: string | null;
          joined_at?: string | null;
          cost_rate_per_hour?: number;
          source_meta?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          first_name?: string | null;
          last_name?: string | null;
          role?: string | null;
          external_id?: string | null;
          status?: string;
          is_invited?: boolean;
          last_active_at?: string | null;
          joined_at?: string | null;
          cost_rate_per_hour?: number;
          source_meta?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      kb_articles: {
        Row: {
          id: string;
          external_id: string;
          title: string;
          permalink: string | null;
          answer: string | null;
          summary: string | null;
          status: string | null;
          latest_version_status: string | null;
          category_name: string | null;
          category_id: string | null;
          root_category_id: string | null;
          tags: string[] | null;
          author_id: string | null;
          author_name: string | null;
          permission: string | null;
          view_count: number | null;
          like_count: number | null;
          dislike_count: number | null;
          web_url: string | null;
          created_time: string | null;
          modified_time: string | null;
          source_meta: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          external_id: string;
          title: string;
          permalink?: string | null;
          answer?: string | null;
          summary?: string | null;
          status?: string | null;
          latest_version_status?: string | null;
          category_name?: string | null;
          category_id?: string | null;
          root_category_id?: string | null;
          tags?: string[] | null;
          author_id?: string | null;
          author_name?: string | null;
          permission?: string | null;
          view_count?: number | null;
          like_count?: number | null;
          dislike_count?: number | null;
          web_url?: string | null;
          created_time?: string | null;
          modified_time?: string | null;
          source_meta?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          external_id?: string;
          title?: string;
          permalink?: string | null;
          answer?: string | null;
          summary?: string | null;
          status?: string | null;
          latest_version_status?: string | null;
          category_name?: string | null;
          category_id?: string | null;
          root_category_id?: string | null;
          tags?: string[] | null;
          author_id?: string | null;
          author_name?: string | null;
          permission?: string | null;
          view_count?: number | null;
          like_count?: number | null;
          dislike_count?: number | null;
          web_url?: string | null;
          created_time?: string | null;
          modified_time?: string | null;
          source_meta?: Record<string, unknown>;
          updated_at?: string;
        };
        Relationships: [];
      };
      validation_cache: {
        Row: {
          id: string;
          kind: "email" | "phone";
          value_hash: string;
          normalized_value: string | null;
          result: Record<string, unknown>;
          expires_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          kind: "email" | "phone";
          value_hash: string;
          normalized_value?: string | null;
          result: Record<string, unknown>;
          expires_at: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          kind?: "email" | "phone";
          value_hash?: string;
          normalized_value?: string | null;
          result?: Record<string, unknown>;
          expires_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      stackshift_outbox: {
        Row: {
          id: string;
          ticket_id: string;
          event_type: string;
          payload: Json;
          sequence: number;
          status: "pending" | "sent" | "dead";
          attempts: number;
          next_attempt_at: string;
          last_error: string | null;
          sent_at: string | null;
          last_attempt_at: string | null;
          last_status_code: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          ticket_id: string;
          event_type: string;
          payload?: Json;
          sequence?: number;
          status?: "pending" | "sent" | "dead";
          attempts?: number;
          next_attempt_at?: string;
          last_error?: string | null;
          sent_at?: string | null;
          last_attempt_at?: string | null;
          last_status_code?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          ticket_id?: string;
          event_type?: string;
          payload?: Json;
          sequence?: number;
          status?: "pending" | "sent" | "dead";
          attempts?: number;
          next_attempt_at?: string;
          last_error?: string | null;
          sent_at?: string | null;
          last_attempt_at?: string | null;
          last_status_code?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "stackshift_outbox_ticket_id_fkey";
            columns: ["ticket_id"];
            isOneToOne: false;
            referencedRelation: "inbox";
            referencedColumns: ["id"];
          }
        ];
      };
      stackshift_support_audit: {
        Row: {
          id: string;
          at: string;
          route: string;
          key_id: string | null;
          site: string | null;
          ticket_ref: string | null;
          outcome: string;
          status_code: number | null;
          latency_ms: number | null;
          ip: string | null;
        };
        Insert: {
          id?: string;
          at?: string;
          route: string;
          key_id?: string | null;
          site?: string | null;
          ticket_ref?: string | null;
          outcome: string;
          status_code?: number | null;
          latency_ms?: number | null;
          ip?: string | null;
        };
        Update: {
          id?: string;
          at?: string;
          route?: string;
          key_id?: string | null;
          site?: string | null;
          ticket_ref?: string | null;
          outcome?: string;
          status_code?: number | null;
          latency_ms?: number | null;
          ip?: string | null;
        };
        Relationships: [];
      };
      stackshift_reconcile_misses: {
        Row: {
          desk_ticket_id: string;
          ticket_number: string | null;
          subject: string;
          site: string | null;
          requester_email: string | null;
          first_seen_at: string;
          last_seen_at: string;
          last_alerted_at: string | null;
          status: "open" | "imported" | "dismissed";
          resolved_by: string | null;
          resolved_at: string | null;
        };
        Insert: {
          desk_ticket_id: string;
          ticket_number?: string | null;
          subject: string;
          site?: string | null;
          requester_email?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
          last_alerted_at?: string | null;
          status?: "open" | "imported" | "dismissed";
          resolved_by?: string | null;
          resolved_at?: string | null;
        };
        Update: {
          ticket_number?: string | null;
          subject?: string;
          site?: string | null;
          requester_email?: string | null;
          last_seen_at?: string;
          last_alerted_at?: string | null;
          status?: "open" | "imported" | "dismissed";
          resolved_by?: string | null;
          resolved_at?: string | null;
        };
        Relationships: [];
      };
      stackshift_parity_signoff: {
        Row: {
          id: string;
          site: string;
          window_from: string;
          window_to: string;
          ticket_count: number;
          report: Json;
          acknowledgements: Json;
          attestations: Json;
          note: string | null;
          signed_by: string;
          signed_at: string;
          revoked_at: string | null;
          revoked_by: string | null;
          revoke_reason: string | null;
        };
        Insert: {
          id?: string;
          site: string;
          window_from: string;
          window_to: string;
          ticket_count: number;
          report: Json;
          acknowledgements?: Json;
          attestations?: Json;
          note?: string | null;
          signed_by: string;
          signed_at?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoke_reason?: string | null;
        };
        Update: {
          revoked_at?: string | null;
          revoked_by?: string | null;
          revoke_reason?: string | null;
        };
        Relationships: [];
      };
      stackshift_idempotency: {
        Row: { key: string; route: string; body_hash: string; response: Json; created_at: string };
        Insert: { key: string; route: string; body_hash: string; response?: Json; created_at?: string };
        Update: { key?: string; route?: string; body_hash?: string; response?: Json; created_at?: string };
        Relationships: [];
      };
      stackshift_rate_limit: {
        Row: { site: string; window_start: string; count: number };
        Insert: { site: string; window_start: string; count?: number };
        Update: { site?: string; window_start?: string; count?: number };
        Relationships: [];
      };
      support_sla_config: {
        Row: { priority: "low" | "normal" | "high" | "critical"; hours: number; updated_at: string };
        Insert: { priority: "low" | "normal" | "high" | "critical"; hours: number; updated_at?: string };
        Update: { priority?: "low" | "normal" | "high" | "critical"; hours?: number; updated_at?: string };
        Relationships: [];
      };
      sla_policy_versions: {
        Row: {
          id: number;
          severity: "low" | "normal" | "high" | "critical";
          reply_days: number;
          close_days: number;
          effective_from: string;
          set_by: string | null;
          set_at: string;
          based_on: number | null;
        };
        Insert: {
          severity: "low" | "normal" | "high" | "critical";
          reply_days: number;
          close_days: number;
          based_on: number;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      sla_policies: {
        Row: {
          severity: "low" | "normal" | "high" | "critical";
          response_value: number;
          response_unit: "window_minutes" | "business_days";
          resolution_value: number;
          resolution_unit: "window_minutes" | "business_days";
          window_start: string;
          window_end: string;
          timezone: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          severity: "low" | "normal" | "high" | "critical";
          response_value: number;
          response_unit: "window_minutes" | "business_days";
          resolution_value: number;
          resolution_unit: "window_minutes" | "business_days";
          window_start?: string;
          window_end?: string;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          severity?: "low" | "normal" | "high" | "critical";
          response_value?: number;
          response_unit?: "window_minutes" | "business_days";
          resolution_value?: number;
          resolution_unit?: "window_minutes" | "business_days";
          window_start?: string;
          window_end?: string;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      checklist_templates: {
        Row: {
          id: string;
          work_type: "support_fix" | "stackshift_i_build" | "general_task";
          lines: Json;
          active: boolean;
          updated_at: string;
        };
        Insert: {
          id?: string;
          work_type: "support_fix" | "stackshift_i_build" | "general_task";
          lines: Json;
          active?: boolean;
          updated_at?: string;
        };
        Update: {
          id?: string;
          work_type?: "support_fix" | "stackshift_i_build" | "general_task";
          lines?: Json;
          active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      spot_checks: {
        Row: {
          month: string;
          drawn_at: string;
          due_on: string;
          population: number;
          sample_size: number;
        };
        Insert: {
          month: string;
          drawn_at?: string;
          due_on: string;
          population: number;
          sample_size: number;
        };
        Update: {
          month?: string;
          drawn_at?: string;
          due_on?: string;
          population?: number;
          sample_size?: number;
        };
        Relationships: [];
      };
      spot_check_items: {
        Row: {
          id: string;
          month: string;
          entity_type: "task" | "inbox" | "project_deliverable";
          entity_id: string;
          project_id: string | null;
          work_type: "support_fix" | "stackshift_i_build" | "general_task";
          lines: Json;
          auto: Json;
          results: Json;
          note: string | null;
          passed: boolean | null;
          reviewer_id: string | null;
          reviewed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          month: string;
          entity_type: "task" | "inbox" | "project_deliverable";
          entity_id: string;
          project_id?: string | null;
          work_type: "support_fix" | "stackshift_i_build" | "general_task";
          lines: Json;
          auto?: Json;
          results?: Json;
          note?: string | null;
          passed?: boolean | null;
          reviewer_id?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          month?: string;
          entity_type?: "task" | "inbox" | "project_deliverable";
          entity_id?: string;
          project_id?: string | null;
          work_type?: "support_fix" | "stackshift_i_build" | "general_task";
          lines?: Json;
          auto?: Json;
          results?: Json;
          note?: string | null;
          passed?: boolean | null;
          reviewer_id?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      escalation_rules: {
        Row: {
          level: "stale" | "high_risk" | "critical" | "overdue" | "all_hands"; recipient_roles: string[]; recipient_profile_ids: string[]; channels: string[]; is_active: boolean;
          updated_at: string; updated_by: string | null;
        };
        Insert: {
          level: "stale" | "high_risk" | "critical" | "overdue" | "all_hands"; recipient_roles?: string[]; recipient_profile_ids?: string[]; channels?: string[]; is_active?: boolean;
          updated_at?: string; updated_by?: string | null;
        };
        Update: {
          level?: "stale" | "high_risk" | "critical" | "overdue" | "all_hands"; recipient_roles?: string[]; recipient_profile_ids?: string[]; channels?: string[]; is_active?: boolean;
          updated_at?: string; updated_by?: string | null;
        };
        Relationships: [];
      };
      // email_recipients / email_only_to: migration 240 (task 614).
      escalation_settings: {
        Row: { id: boolean; go_live_date: string | null; email_mode: "off" | "dry_run" | "live"; email_send_cap: number; ticket_pm_fallback: "all_pm" | "none" | "named"; ticket_pm_fallback_profile_ids: string[]; email_recipients: "normal" | "only"; email_only_to: string[]; updated_at: string; updated_by: string | null };
        Insert: { id?: boolean; go_live_date?: string | null; email_mode?: "off" | "dry_run" | "live"; email_send_cap?: number; ticket_pm_fallback?: "all_pm" | "none" | "named"; ticket_pm_fallback_profile_ids?: string[]; email_recipients?: "normal" | "only"; email_only_to?: string[]; updated_at?: string; updated_by?: string | null };
        Update: { id?: boolean; go_live_date?: string | null; email_mode?: "off" | "dry_run" | "live"; email_send_cap?: number; ticket_pm_fallback?: "all_pm" | "none" | "named"; ticket_pm_fallback_profile_ids?: string[]; email_recipients?: "normal" | "only"; email_only_to?: string[]; updated_at?: string; updated_by?: string | null };
        Relationships: [];
      };
      // Task 596 — migration 235 (AI triage of incoming Desk email). WRITTEN, NOT APPLIED: code degrades on 42P01.
      desk_triage_settings: {
        Row: { id: boolean; mode: "off" | "dry_run" | "live"; nonticket_threshold: number; updated_by: string | null; updated_at: string; last_digest_at: string | null; ai_priority: boolean; mood_alerts: boolean }; // last_digest_at: migration 238 (task 603); ai_priority / mood_alerts: migration 255 (task 630)
        Insert: { id?: boolean; mode?: "off" | "dry_run" | "live"; nonticket_threshold?: number; updated_by?: string | null; updated_at?: string; last_digest_at?: string | null; ai_priority?: boolean; mood_alerts?: boolean };
        Update: { id?: boolean; mode?: "off" | "dry_run" | "live"; nonticket_threshold?: number; updated_by?: string | null; updated_at?: string; last_digest_at?: string | null; ai_priority?: boolean; mood_alerts?: boolean };
        Relationships: [];
      };
      // Task 625 (migration 245): the Desk › Tickets daily check settings (singleton).
      ticket_check_settings: {
        Row: {
          id: boolean; enabled: boolean; run_days: "weekdays" | "daily"; stale_days: number; on_hold_days: number; checks: Json; ai_suggestions: boolean;
          recipient_roles: string[]; recipient_profile_ids: string[]; last_run_at: string | null; updated_by: string | null; updated_at: string;
        };
        Insert: {
          id?: boolean; enabled?: boolean; run_days?: "weekdays" | "daily"; stale_days?: number; on_hold_days?: number; checks?: Json; ai_suggestions?: boolean;
          recipient_roles?: string[]; recipient_profile_ids?: string[]; last_run_at?: string | null; updated_by?: string | null; updated_at?: string;
        };
        Update: {
          id?: boolean; enabled?: boolean; run_days?: "weekdays" | "daily"; stale_days?: number; on_hold_days?: number; checks?: Json; ai_suggestions?: boolean;
          recipient_roles?: string[]; recipient_profile_ids?: string[]; last_run_at?: string | null; updated_by?: string | null; updated_at?: string;
        };
        Relationships: [];
      };
      // Task 666 (migration 259): WebriQ Helpdesk. WRITTEN, NOT APPLIED: code degrades on 42P01 / PGRST205.
      helpdesk_users: {
        Row: { user_id: string; customer_id: string; email: string; added_by: string | null; added_at: string; joined_at: string | null; removed_at: string | null; removed_by: string | null; email_updates: boolean };
        Insert: { user_id: string; customer_id: string; email: string; added_by?: string | null; added_at?: string; joined_at?: string | null; removed_at?: string | null; removed_by?: string | null; email_updates?: boolean };
        Update: { user_id?: string; customer_id?: string; email?: string; added_by?: string | null; added_at?: string; joined_at?: string | null; removed_at?: string | null; removed_by?: string | null; email_updates?: boolean };
        Relationships: [];
      };
      helpdesk_tags: {
        Row: { id: string; customer_id: string; name: string; created_by: string | null; created_at: string };
        Insert: { id?: string; customer_id: string; name: string; created_by?: string | null; created_at?: string };
        Update: { id?: string; customer_id?: string; name?: string; created_by?: string | null; created_at?: string };
        Relationships: [];
      };
      ticket_tags: {
        Row: { ticket_id: string; tag_id: string; created_by: string | null; created_at: string };
        Insert: { ticket_id: string; tag_id: string; created_by?: string | null; created_at?: string };
        Update: { ticket_id?: string; tag_id?: string; created_by?: string | null; created_at?: string };
        Relationships: [];
      };
      ticket_links: {
        Row: { id: string; ticket_id: string; comment_id: string | null; url: string; label: string | null; created_by: string | null; created_at: string };
        Insert: { id?: string; ticket_id: string; comment_id?: string | null; url: string; label?: string | null; created_by?: string | null; created_at?: string };
        Update: { id?: string; ticket_id?: string; comment_id?: string | null; url?: string; label?: string | null; created_by?: string | null; created_at?: string };
        Relationships: [];
      };
      helpdesk_reads: {
        Row: { user_id: string; ticket_id: string; seen_at: string };
        Insert: { user_id: string; ticket_id: string; seen_at?: string };
        Update: { user_id?: string; ticket_id?: string; seen_at?: string };
        Relationships: [];
      };
      // Task 631 (migration 256): Settings › AI reply singleton. WRITTEN, NOT APPLIED: code degrades on 42P01.
      desk_reply_settings: {
        Row: { id: boolean; enabled: boolean; house_rules: string; use_kb: boolean; use_past_replies: boolean; past_reply_days: number; draft_length: "short" | "medium" | "long"; updated_by: string | null; updated_at: string };
        Insert: { id?: boolean; enabled?: boolean; house_rules?: string; use_kb?: boolean; use_past_replies?: boolean; past_reply_days?: number; draft_length?: "short" | "medium" | "long"; updated_by?: string | null; updated_at?: string };
        Update: { id?: boolean; enabled?: boolean; house_rules?: string; use_kb?: boolean; use_past_replies?: boolean; past_reply_days?: number; draft_length?: "short" | "medium" | "long"; updated_by?: string | null; updated_at?: string };
        Relationships: [];
      };
      // Task 628 (migration 250): a Desk Reply/Forward scheduled to send later. WRITTEN, NOT APPLIED: code degrades on 42P01.
      desk_scheduled_replies: {
        Row: {
          id: string; inbox_id: string; created_by: string; mode: "reply" | "forward"; body_html: string;
          to_emails: string[]; cc_emails: string[]; bcc_emails: string[]; forward_message_id: string | null; expected_attachments: number | null;
          send_at: string; version: number; status: "scheduled" | "sending" | "sent" | "cancelled" | "failed"; error: string | null;
          sent_message_id: string | null; qstash_message_id: string | null; claimed_at: string | null; created_at: string; updated_at: string;
        };
        Insert: {
          id?: string; inbox_id: string; created_by: string; mode: "reply" | "forward"; body_html: string;
          to_emails?: string[]; cc_emails?: string[]; bcc_emails?: string[]; forward_message_id?: string | null; expected_attachments?: number | null;
          send_at: string; version?: number; status?: "scheduled" | "sending" | "sent" | "cancelled" | "failed"; error?: string | null;
          sent_message_id?: string | null; qstash_message_id?: string | null; claimed_at?: string | null; created_at?: string; updated_at?: string;
        };
        Update: {
          id?: string; inbox_id?: string; created_by?: string; mode?: "reply" | "forward"; body_html?: string;
          to_emails?: string[]; cc_emails?: string[]; bcc_emails?: string[]; forward_message_id?: string | null; expected_attachments?: number | null;
          send_at?: string; version?: number; status?: "scheduled" | "sending" | "sent" | "cancelled" | "failed"; error?: string | null;
          sent_message_id?: string | null; qstash_message_id?: string | null; claimed_at?: string | null; created_at?: string; updated_at?: string;
        };
        Relationships: [];
      };
      inbox_triage: {
        Row: {
          inbox_id: string; ticket: "TICKET" | "NON_TICKET"; reason: string | null; severity: "CRITICAL" | "HIGH" | "NORMAL" | "LOW" | null;
          mood: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE"; evidence: Json; confidence: number; model: string | null; mode: "dry_run" | "live";
          applied: boolean; would_alert: boolean; alerted_at: string | null; classified_at: string;
          mood_current: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE" | null; mood_override_by: string | null; mood_override_at: string | null;
          needs_info: boolean | null; needs_info_missing: string[] | null; needs_info_evidence: string | null; // 244 (task 618)
        };
        Insert: {
          inbox_id: string; ticket: "TICKET" | "NON_TICKET"; reason?: string | null; severity?: "CRITICAL" | "HIGH" | "NORMAL" | "LOW" | null;
          mood: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE"; evidence?: Json; confidence: number; model?: string | null; mode: "dry_run" | "live";
          applied?: boolean; would_alert?: boolean; alerted_at?: string | null; classified_at?: string;
          mood_current?: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE" | null; mood_override_by?: string | null; mood_override_at?: string | null;
          needs_info?: boolean | null; needs_info_missing?: string[] | null; needs_info_evidence?: string | null;
        };
        Update: {
          inbox_id?: string; ticket?: "TICKET" | "NON_TICKET"; reason?: string | null; severity?: "CRITICAL" | "HIGH" | "NORMAL" | "LOW" | null;
          mood?: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE"; evidence?: Json; confidence?: number; model?: string | null; mode?: "dry_run" | "live";
          applied?: boolean; would_alert?: boolean; alerted_at?: string | null; classified_at?: string;
          mood_current?: "SATISFIED" | "NEUTRAL" | "FRUSTRATED" | "IRATE" | null; mood_override_by?: string | null; mood_override_at?: string | null;
          needs_info?: boolean | null; needs_info_missing?: string[] | null; needs_info_evidence?: string | null;
        };
        Relationships: [];
      };
      escalation_log: {
        Row: {
          id: number; run_at: string; scope: "daily" | "allhands"; kind: "raise" | "digest" | "email" | "cap_exceeded" | "run";
          entity_type: "task" | "inbox" | null; entity_id: string | null; old_level: string | null; new_level: string | null;
          recipient_ids: string[]; channels: string[]; email_mode: string | null; dry_run: boolean; status: "ok" | "failed"; recipient_id: string | null; digest_day: string | null; detail: Json;
        };
        Insert: {
          id?: number; run_at?: string; scope: "daily" | "allhands"; kind: "raise" | "digest" | "email" | "cap_exceeded" | "run";
          entity_type?: "task" | "inbox" | null; entity_id?: string | null; old_level?: string | null; new_level?: string | null;
          recipient_ids?: string[]; channels?: string[]; email_mode?: string | null; dry_run?: boolean; status?: "ok" | "failed"; recipient_id?: string | null; digest_day?: string | null; detail?: Json;
        };
        Update: {
          id?: number; run_at?: string; scope?: "daily" | "allhands"; kind?: "raise" | "digest" | "email" | "cap_exceeded" | "run";
          entity_type?: "task" | "inbox" | null; entity_id?: string | null; old_level?: string | null; new_level?: string | null;
          recipient_ids?: string[]; channels?: string[]; email_mode?: string | null; dry_run?: boolean; status?: "ok" | "failed"; recipient_id?: string | null; digest_day?: string | null; detail?: Json;
        };
        Relationships: [];
      };
      validation_logs: {
        Row: {
          id: string;
          kind: "email" | "phone";
          value_hash: string;
          allowed: boolean;
          risk_level: "low" | "medium" | "high" | "unknown";
          risk_score: number | null;
          reason_code: string;
          degraded: boolean;
          cache_hit: boolean;
          abstract_calls: Record<string, unknown>;
          source: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          kind: "email" | "phone";
          value_hash: string;
          allowed: boolean;
          risk_level: "low" | "medium" | "high" | "unknown";
          risk_score?: number | null;
          reason_code: string;
          degraded?: boolean;
          cache_hit?: boolean;
          abstract_calls?: Record<string, unknown>;
          source?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          kind?: "email" | "phone";
          value_hash?: string;
          allowed?: boolean;
          risk_level?: "low" | "medium" | "high" | "unknown";
          risk_score?: number | null;
          reason_code?: string;
          degraded?: boolean;
          cache_hit?: boolean;
          abstract_calls?: Record<string, unknown>;
          source?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      kb_entries: {
        Row: {
          id: string;
          request_pattern: string | null;
          embedding: unknown;
          classification: string | null;
          lane: number | null;
          tools_used: string[] | null;
          execution_steps: Json | null;
          outcome: string | null;
          project_id: string | null;
          use_count: number | null;
          flagged: boolean | null;
          created_at: string | null;
          last_used_at: string | null;
        };
        Insert: {
          id?: string;
          request_pattern?: string | null;
          embedding?: unknown;
          classification?: string | null;
          lane?: number | null;
          tools_used?: string[] | null;
          execution_steps?: Json | null;
          outcome?: string | null;
          project_id?: string | null;
          use_count?: number | null;
          flagged?: boolean | null;
          created_at?: string | null;
          last_used_at?: string | null;
        };
        Update: {
          id?: string;
          request_pattern?: string | null;
          embedding?: unknown;
          classification?: string | null;
          lane?: number | null;
          tools_used?: string[] | null;
          execution_steps?: Json | null;
          outcome?: string | null;
          project_id?: string | null;
          use_count?: number | null;
          flagged?: boolean | null;
          last_used_at?: string | null;
        };
        Relationships: [];
      };
      task_logs: {
        Row: {
          id: string;
          task_id: string | null;
          project_id: string | null;
          description: string | null;
          lane: number | null;
          tools_called: string[] | null;
          result: string | null;
          kb_hit: boolean | null;
          triggered_by: string | null;
          triggered_by_id: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          task_id?: string | null;
          project_id?: string | null;
          description?: string | null;
          lane?: number | null;
          tools_called?: string[] | null;
          result?: string | null;
          kb_hit?: boolean | null;
          triggered_by?: string | null;
          triggered_by_id?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          task_id?: string | null;
          project_id?: string | null;
          description?: string | null;
          lane?: number | null;
          tools_called?: string[] | null;
          result?: string | null;
          kb_hit?: boolean | null;
          triggered_by?: string | null;
          triggered_by_id?: string | null;
        };
        Relationships: [];
      };
      kb_corrections: {
        Row: {
          id: string;
          kb_entry_id: string | null;
          original_lane: number | null;
          corrected_lane: number | null;
          corrected_by: string | null;
          reason: string | null;
          corrected_at: string | null;
        };
        Insert: {
          id?: string;
          kb_entry_id?: string | null;
          original_lane?: number | null;
          corrected_lane?: number | null;
          corrected_by?: string | null;
          reason?: string | null;
          corrected_at?: string | null;
        };
        Update: {
          id?: string;
          kb_entry_id?: string | null;
          original_lane?: number | null;
          corrected_lane?: number | null;
          corrected_by?: string | null;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "kb_corrections_kb_entry_id_fkey";
            columns: ["kb_entry_id"];
            isOneToOne: false;
            referencedRelation: "kb_entries";
            referencedColumns: ["id"];
          }
        ];
      };
      mcp_oauth_clients: {
        Row: {
          id: string;
          client_id: string;
          client_name: string;
          redirect_uris: string[];
          token_endpoint_auth_method: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          client_name: string;
          redirect_uris: string[];
          token_endpoint_auth_method?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          client_name?: string;
          redirect_uris?: string[];
          token_endpoint_auth_method?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      mcp_oauth_authorization_codes: {
        Row: {
          code: string;
          client_id: string;
          user_id: string;
          redirect_uri: string;
          code_challenge: string;
          code_challenge_method: string;
          scopes: string[];
          supabase_refresh_token: string;
          expires_at: string;
          used_at: string | null;
        };
        Insert: {
          code: string;
          client_id: string;
          user_id: string;
          redirect_uri: string;
          code_challenge: string;
          code_challenge_method?: string;
          scopes: string[];
          supabase_refresh_token: string;
          expires_at: string;
          used_at?: string | null;
        };
        Update: {
          code?: string;
          client_id?: string;
          user_id?: string;
          redirect_uri?: string;
          code_challenge?: string;
          code_challenge_method?: string;
          scopes?: string[];
          supabase_refresh_token?: string;
          expires_at?: string;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_authorization_codes_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "mcp_oauth_clients";
            referencedColumns: ["client_id"];
          }
        ];
      };
      mcp_oauth_tokens: {
        Row: {
          id: string;
          access_token_hash: string;
          refresh_token_hash: string;
          client_id: string;
          user_id: string;
          scopes: string[];
          supabase_refresh_token: string;
          access_token_expires_at: string;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          access_token_hash: string;
          refresh_token_hash: string;
          client_id: string;
          user_id: string;
          scopes: string[];
          supabase_refresh_token: string;
          access_token_expires_at: string;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          access_token_hash?: string;
          refresh_token_hash?: string;
          client_id?: string;
          user_id?: string;
          scopes?: string[];
          supabase_refresh_token?: string;
          access_token_expires_at?: string;
          revoked_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_oauth_tokens_client_id_fkey";
            columns: ["client_id"];
            isOneToOne: false;
            referencedRelation: "mcp_oauth_clients";
            referencedColumns: ["client_id"];
          }
        ];
      };
      mcp_tool_invocation_logs: {
        Row: {
          id: string;
          user_id: string | null;
          client_id: string | null;
          tool_name: string;
          scopes_used: string[] | null;
          status: string;
          error_message: string | null;
          duration_ms: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          client_id?: string | null;
          tool_name: string;
          scopes_used?: string[] | null;
          status?: string;
          error_message?: string | null;
          duration_ms?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          client_id?: string | null;
          tool_name?: string;
          scopes_used?: string[] | null;
          status?: string;
          error_message?: string | null;
          duration_ms?: number | null;
          created_at?: string;
        };
        Relationships: [];
      };
      drive_folders: {
        Row: {
          id: string;
          owner_id: string;
          parent_folder_id: string | null;
          name: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          parent_folder_id?: string | null;
          name: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          parent_folder_id?: string | null;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "drive_folders_parent_folder_id_fkey";
            columns: ["parent_folder_id"];
            isOneToOne: false;
            referencedRelation: "drive_folders";
            referencedColumns: ["id"];
          }
        ];
      };
      drive_files: {
        Row: {
          id: string;
          owner_id: string;
          uploaded_by: string | null;
          folder_id: string | null;
          file_name: string;
          file_path: string;
          file_size: number | null;
          file_mime_type: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          uploaded_by?: string | null;
          folder_id?: string | null;
          file_name: string;
          file_path: string;
          file_size?: number | null;
          file_mime_type?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          uploaded_by?: string | null;
          folder_id?: string | null;
          file_name?: string;
          file_path?: string;
          file_size?: number | null;
          file_mime_type?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "drive_files_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "drive_folders";
            referencedColumns: ["id"];
          }
        ];
      };
      drive_shares: {
        Row: {
          id: string;
          folder_id: string | null;
          file_id: string | null;
          user_id: string | null;
          role: string | null;
          permission: "view" | "edit";
          added_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          folder_id?: string | null;
          file_id?: string | null;
          user_id?: string | null;
          role?: string | null;
          permission: "view" | "edit";
          added_by?: string | null;
          created_at?: string;
        };
        Update: {
          permission?: "view" | "edit";
        };
        Relationships: [
          {
            foreignKeyName: "drive_shares_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "drive_folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "drive_shares_file_id_fkey";
            columns: ["file_id"];
            isOneToOne: false;
            referencedRelation: "drive_files";
            referencedColumns: ["id"];
          }
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      // Task 666 — migration 259 (WebriQ Helpdesk client RPCs). WRITTEN, NOT APPLIED: callers degrade on 42883 / PGRST202.
      helpdesk_rls_applied: { Args: Record<string, never>; Returns: boolean };
      helpdesk_my_projects: { Args: Record<string, never>; Returns: { id: string; name: string; status: string }[] };
      helpdesk_create_request: {
        Args: { p_project_id: string; p_title: string; p_details: string; p_request_type: string; p_urgent: boolean; p_tag_ids: string[] | null; p_links: Json | null };
        Returns: string;
      };
      helpdesk_add_comment: { Args: { p_ticket_id: string; p_body: string; p_links: Json | null }; Returns: string };
      helpdesk_reopen: { Args: { p_ticket_id: string; p_reason: string }; Returns: undefined };
      helpdesk_review: { Args: { p_ticket_id: string; p_outcome: string; p_note: string | null }; Returns: undefined };
      helpdesk_create_tag: { Args: { p_name: string }; Returns: string };
      helpdesk_set_tags: { Args: { p_ticket_id: string; p_tag_ids: string[] }; Returns: undefined };
      helpdesk_mark_seen: { Args: { p_ticket_id: string }; Returns: undefined };
      helpdesk_set_email_updates: { Args: { p_on: boolean }; Returns: undefined };
      helpdesk_my_contacts: { Args: Record<string, never>; Returns: { project_id: string; project_name: string; contact_name: string | null; contact_email: string }[] };
      // Task 512 — migration 219.
      set_due_date: {
        Args: { p_entity_type: string; p_entity_id: string; p_due_date: string | null; p_reason?: string | null; p_note?: string | null; p_linked_task_id?: string | null; p_require_reason?: boolean };
        Returns: Json;
      };
      set_status_with_acceptance: {
        Args: { p_entity_type: string; p_entity_id: string; p_status: string; p_outcome?: string | null; p_return_reason?: string | null; p_note?: string | null; p_require_outcome?: boolean };
        Returns: Json;
      };
      // Task 525 — migration 229.
      spot_check_mark_line: {
        Args: { p_item: string; p_line?: string | null; p_result?: string | null; p_note?: string | null };
        Returns: Json;
      };
      correct_baseline: {
        Args: { p_entity_type: string; p_entity_id: string; p_new_date: string; p_note: string };
        Returns: Json;
      };
      set_improvement_live: {
        Args: { p_id: string };
        Returns: Json;
      };
      verify_improvement: {
        Args: { p_id: string; p_evidence: string; p_metric_before: string; p_metric_after: string; p_wiki_page_id?: string | null };
        Returns: Json;
      };
      decide_deadline_change: {
        Args: { p_id: number; p_decision: string; p_note?: string | null };
        Returns: undefined;
      };
      apply_programme_kickoff: {
        Args: { p_project_id: string; p_started_at: string; p_kickoff_date: string; p_patches: Json; p_reason?: string | null; p_note?: string | null; p_require_reason?: boolean };
        Returns: Json;
      };
      apply_programme_dates: {
        Args: { p_project_id: string; p_patches: Json; p_reason?: string | null; p_note?: string | null; p_require_reason?: boolean };
        Returns: Json;
      };
      add_deadline_reason: {
        Args: { p_id: number; p_reason: string; p_note?: string | null; p_linked_task_id?: string | null };
        Returns: undefined;
      };
      stackshift_rate_limit_hit: {
        Args: { p_site: string; p_window?: string };
        Returns: number;
      };
      stackshift_ticket_message_stats: {
        Args: { p_ticket_ids: string[] };
        Returns: { ticket_id: string; message_count: number; last_message_at: string | null }[];
      };
      project_attachment_counts: {
        Args: { p_project_id: string };
        Returns: { entity_id: string; attachment_count: number }[];
      };
      drive_folder_level: {
        Args: { p_folder_id: string };
        Returns: number;
      };
      drive_file_level: {
        Args: { p_file_id: string };
        Returns: number;
      };
      hr_has_direct_reports: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      // Task 508 — migration 196. admin/super_admin → 'all'; missing row → 'none'.
      my_permission: {
        Args: { p_action: string };
        Returns: "all" | "member" | "own" | "none";
      };
      record_project_view: {
        Args: { p_project_id: string };
        Returns: undefined;
      };
      touch_project_view: {
        Args: { p_project_id: string };
        Returns: undefined;
      };
      wiki_page_draft_holders: {
        Args: { p_page_id: string };
        Returns: {
          user_id: string;
          full_name: string | null;
          email: string | null;
          updated_at: string;
          base_revision: number;
          // Migration 198 — absent until applied; null = autosave scratch only.
          saved_at?: string | null;
        }[];
      };
      wiki_save_page: {
        Args: {
          p_page_id: string;
          p_base_revision: number;
          p_title?: string | null;
          p_content_html?: string | null;
          p_tags?: string[] | null;
          p_status?: string | null;
          p_kind?: string;
          p_restored_from?: string | null;
        };
        Returns: Database["public"]["Tables"]["wiki_pages"]["Row"];
      };
      wiki_save_working_copy: {
        Args: {
          p_page_id: string;
          p_base_revision: number;
          p_title: string;
          p_content_html: string;
          p_tags?: string[] | null;
          p_kind?: string;
        };
        Returns: Database["public"]["Tables"]["wiki_pages"]["Row"];
      };
      wiki_publish_page: {
        Args: { p_page_id: string; p_base_revision: number };
        Returns: Database["public"]["Tables"]["wiki_pages"]["Row"];
      };
      wiki_restore_revision: {
        Args: { p_page_id: string; p_revision_id: string; p_base_revision: number };
        Returns: Database["public"]["Tables"]["wiki_pages"]["Row"];
      };
      force_logout_all_except: {
        Args: {
          exclude_user_id: string;
        };
        Returns: {
          action: string;
          count: number;
        }[];
      };
      match_kb_entries: {
        Args: {
          query_embedding: unknown;
          match_threshold: number;
          match_count: number;
        };
        Returns: {
          id: string;
          request_pattern: string;
          classification: string;
          lane: number;
          execution_steps: Json;
          similarity: number;
        }[];
      };
      match_kb_by_text: {
        Args: {
          query_text: string;
          match_threshold?: number;
          match_count?: number;
        };
        Returns: {
          id: string;
          request_pattern: string;
          classification: string;
          lane: number;
          execution_steps: Json;
          similarity: number;
        }[];
      };
      get_project_task_counts: {
        Args: {
          p_project_ids: string[];
        };
        Returns: {
          project_id: string;
          total: number;
          done: number;
        }[];
      };
      get_project_issue_counts: {
        Args: {
          p_project_ids: string[];
        };
        Returns: {
          project_id: string;
          total: number;
          done: number;
        }[];
      };
      sync_inbox_ticket_number_sequence: {
        Args: Record<string, never>;
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

// Convenience row types — public schema
export type CustomerRow = Database["public"]["Tables"]["customers"]["Row"];
export type CustomerProductRow = Database["public"]["Tables"]["customer_products"]["Row"];
export type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
export type ClassificationRecordRow = Database["public"]["Tables"]["classification_records"]["Row"];
export type RequirementsAssessmentRow = Database["public"]["Tables"]["requirements_assessments"]["Row"];
export type ImplementationPlanRow = Database["public"]["Tables"]["implementation_plans"]["Row"];
export type ExecutionRecordRow = Database["public"]["Tables"]["execution_records"]["Row"];
export type ReplyDraftRow = Database["public"]["Tables"]["reply_drafts"]["Row"];
export type PlaybookRow = Database["public"]["Tables"]["playbooks"]["Row"];
export type LLMInvocationLogRow = Database["public"]["Tables"]["llm_invocation_logs"]["Row"];
export type DigestLogRow = Database["public"]["Tables"]["digest_logs"]["Row"];
export type LLMConfigRow = Database["public"]["Tables"]["llm_config"]["Row"];
export type UserRoleRow = Database["public"]["Tables"]["user_roles"]["Row"];
export type CustomerAssetRow = Database["public"]["Tables"]["customer_assets"]["Row"];
export type CustomerPhaseRow = Database["public"]["Tables"]["customer_phases"]["Row"];
export type CustomerDeliverableRow = Database["public"]["Tables"]["customer_deliverables"]["Row"];
export type OnboardingInternalDeliverableRow = Database["public"]["Tables"]["onboarding_internal_deliverables"]["Row"];
// Task 429 — unified programme tables (see the table comments above).
export type ProjectPhaseRow = Database["public"]["Tables"]["project_phases"]["Row"];
export type ProjectDeliverableRow = Database["public"]["Tables"]["project_deliverables"]["Row"];
export type PhaseProgrammeStateRow = Database["public"]["Tables"]["phase_programme_state"]["Row"];
export type TaskRow = Database["public"]["Tables"]["tasks"]["Row"];
export type InboxRow = Database["public"]["Tables"]["inbox"]["Row"];
export type TicketRow = Database["public"]["Tables"]["tickets"]["Row"];
export type EventBusRow = Database["public"]["Tables"]["event_bus"]["Row"];
export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];
export type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];
export type KbEntryRow = Database["public"]["Tables"]["kb_entries"]["Row"];
export type TaskLogRow = Database["public"]["Tables"]["task_logs"]["Row"];
export type KbCorrectionRow = Database["public"]["Tables"]["kb_corrections"]["Row"];
export type McpOAuthClientRow = Database["public"]["Tables"]["mcp_oauth_clients"]["Row"];
export type McpOAuthAuthorizationCodeRow = Database["public"]["Tables"]["mcp_oauth_authorization_codes"]["Row"];
export type McpOAuthTokenRow = Database["public"]["Tables"]["mcp_oauth_tokens"]["Row"];
export type McpToolInvocationLogRow = Database["public"]["Tables"]["mcp_tool_invocation_logs"]["Row"];

// Convenience row types — hr schema
// Note: hr.* queries require .schema("hr").from("employees") on the Supabase client
export type HrEmployeeRow = Database["hr"]["Tables"]["employees"]["Row"];
export type HrLeaveRequestRow = Database["hr"]["Tables"]["leave_requests"]["Row"];
export type HrLeaveBalanceRow = Database["hr"]["Tables"]["leave_balances"]["Row"];
export type HrAttendanceDayRow = Database["hr"]["Tables"]["attendance_days"]["Row"];
export type HrTimesheetRow = Database["hr"]["Tables"]["timesheets"]["Row"];
