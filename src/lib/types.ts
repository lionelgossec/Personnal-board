export type Role = 'owner' | 'adult' | 'kiosk' | 'person'
export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export type Member = { id: string; user_id: string | null; display_name: string; role: Role }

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
  /** Les personnes suivantes, s'il y en a plusieurs. */
  also_ids: string[]
  priority: 'normal' | 'high'
  due_on: string | null
  due_time: string | null
  repeat: Repeat
  done_at: string | null
  last_done_at: string | null
  created_at: string
  deleted_at: string | null
}

/** Plusieurs rappels se notent avec « + », toujours dans cet ordre. */
export type Reminder = 'none' | 'hour' | 'eve' | 'hour+eve'
export type Alert = Reminder | 'quarter' | 'quarter+hour' | 'quarter+eve' | 'quarter+hour+eve'

export type Event = {
  id: string
  title: string
  /** null = « Nous deux » */
  assignee_id: string | null
  /** Les personnes suivantes, s'il y en a plusieurs. */
  also_ids: string[]
  starts_on: string
  /** null = toute la journée */
  start_time: string | null
  end_time: string | null
  reminder: Reminder
  repeat: 'none' | 'weekly'
  repeat_until: string | null
  skip_holidays: boolean
  /** Séances retirées une par une. */
  skipped_on: string[]
  created_at: string
  deleted_at: string | null
}

/** Premier et dernier jour sans classe. */
export type Holiday = { starts_on: string; ends_on: string }

export type Recipe = {
  id: string
  name: string
  /** Un ingrédient par ligne. */
  ingredients: string
  instructions: string
  created_at: string
  deleted_at: string | null
}

/** Le repas d'un soir. */
export type Meal = { day: string; recipe_id: string | null; label: string }

export type HomeCategory = 'upkeep' | 'pool' | 'garden' | 'works' | 'equipment'

export type HomeItem = {
  id: string
  category: HomeCategory
  title: string
  notes: string
  /** null = « Nous deux » */
  assignee_id: string | null
  /** Les personnes suivantes, s'il y en a plusieurs. */
  also_ids: string[]
  due_on: string | null
  /** null = une seule fois */
  every_months: 1 | 3 | 6 | 12 | null
  /** Travaux seulement. */
  progress: 'idea' | 'doing' | 'done'
  /** Équipements seulement. */
  warranty_until: string | null
  created_at: string
  deleted_at: string | null
}

/** Une ligne par « C'est fait ». */
export type HomeLog = { id: string; item_id: string; done_on: string; note: string; created_at: string }

export type WorkKind = 'task' | 'reminder' | 'meeting' | 'focus' | 'document' | 'answer'

/** Espace de travail : visible par le seul responsable du foyer. */
export type WorkItem = {
  id: string
  kind: WorkKind
  title: string
  /** null = une tâche sans date */
  due_on: string | null
  start_time: string | null
  /** Rendez-vous seulement, comme le lieu et l'alerte. */
  end_time: string | null
  place: string
  alert: Alert
  /** Concentration seulement : durée, et document préparé. */
  minutes: number
  target_id: string | null
  /** Document et réponse : alertes à 8 h, tant de jours avant. */
  alert_days: number[]
  /** Réponse : attendue, ou à donner. */
  waiting: boolean
  done_at: string | null
  created_at: string
  deleted_at: string | null
}

export type Place = { id: string; name: string; latitude: number; longitude: number; pinned_at: string | null; created_at: string }
