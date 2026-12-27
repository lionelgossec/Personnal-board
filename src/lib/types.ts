export type Role = 'owner' | 'adult' | 'kiosk'
export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export type Member = { id: string; user_id: string; display_name: string; role: Role }

export type Household = {
  id: string
  name: string
  backup_public_key: string | null
  last_backup_at: string | null
}

export type ShoppingItem = {
  id: string
  label: string
  quantity: string
  done_at: string | null
  created_at: string
  deleted_at: string | null
}

export type Task = {
  id: string
  title: string
  notes: string
  /** null = « Nous deux » */
  assignee_id: string | null
  priority: 'normal' | 'high'
  due_on: string | null
  due_time: string | null
  repeat: Repeat
  done_at: string | null
  last_done_at: string | null
  created_at: string
  deleted_at: string | null
}
