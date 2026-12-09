import { getDb, setSetting } from './index'
import { saveSchool } from '../services/school'
import { createUser } from '../services/users'
import { saveClass, saveSection, saveSubject, saveExamTerm } from '../services/academics'
import { saveStudent } from '../services/students'
import { saveStaff } from '../services/staff'
import type { SchoolDefaults } from '../brand'

/**
 * Fills an empty database with a school prepared in the factory: its details,
 * the owner account, classes and sections, subjects, terms, students and staff.
 *
 * It goes through the same service functions the app itself uses, so every
 * rule (student codes, PIN hashing, validation) holds exactly as it would if a
 * person had typed it all in. Used at build time (seed-cli) and when a school
 * opens its data file on first start.
 */
export interface Plan {
  school: SchoolDefaults & { academic_year_start?: string; academic_year_end?: string }
  owner?: { name?: string; username?: string; pin?: string; security_question?: string; security_answer?: string }
  classes?: { name: string; name_ar?: string; grade_level?: number; sections?: string[] }[]
  subjects?: { name: string; name_ar?: string }[]
  terms?: { name: string; name_ar?: string }[]
  students?: Record<string, string>[]
  staff?: Record<string, string>[]
}

export interface PlanSummary { school: string; classes: number; sections: number; subjects: number; students: number; staff: number }

export function applyPlan(plan: Plan, say: (line: string) => void = () => {}): PlanSummary {
  const db = getDb()

  const year = new Date().getFullYear()
  saveSchool({
    name: plan.school.name || 'My School',
    name_ar: plan.school.name_ar ?? null,
    address: plan.school.address ?? null,
    phone: plan.school.phone ?? null,
    email: plan.school.email ?? null,
    academic_year_start: plan.school.academic_year_start ?? `${year}-09-01`,
    academic_year_end: plan.school.academic_year_end ?? `${year + 1}-06-30`,
    currency: plan.school.currency ?? 'LYD',
    language: plan.school.language ?? 'en',
    grading_scale: plan.school.grading_scale ?? 'percentage',
    calendar_type: plan.school.calendar_type ?? 'gregorian',
    numeral_system: plan.school.numeral_system ?? 'western',
    // The wizard has nothing left to ask.
    setup_complete: 1,
  })
  setSetting('whatsapp_country_code', plan.school.country_code || '218')
  say(`school: ${plan.school.name ?? 'My School'}`)

  // The owner account, so somebody can sign in the moment it is installed.
  const owner = createUser({
    name: plan.owner?.name || 'School Owner',
    username: (plan.owner?.username || 'owner').toLowerCase(),
    pin: plan.owner?.pin || '0000',
    role: 'owner',
    security_question: plan.owner?.security_question ?? null,
    security_answer: plan.owner?.security_answer ?? null,
  })
  say(`owner:  ${owner.username} (PIN ${plan.owner?.pin || '0000'})`)

  // Classes and their sections, remembered by name so students can be placed.
  const sectionByName = new Map<string, number>()
  let sectionCount = 0
  const classTx = db.transaction(() => {
    for (const [i, c] of (plan.classes ?? []).entries()) {
      const klass = saveClass({
        name: c.name,
        name_ar: c.name_ar ?? null,
        grade_level: c.grade_level ?? i + 1,
      })
      const sections = c.sections?.length ? c.sections : ['A']
      for (const s of sections) {
        const section = saveSection({ class_id: klass.id, name: s })
        sectionCount++
        sectionByName.set(`${c.name.toLowerCase()}|${s.toLowerCase()}`, section.id)
        sectionByName.set(`${c.name.toLowerCase()}|`, sectionByName.get(`${c.name.toLowerCase()}|`) ?? section.id)
      }
    }
  })
  classTx()
  if (plan.classes?.length) say(`classes: ${plan.classes.length}, sections: ${sectionCount}`)

  const subjectTx = db.transaction(() => {
    for (const s of plan.subjects ?? []) saveSubject({ name: s.name, name_ar: s.name_ar ?? null })
  })
  subjectTx()
  if (plan.subjects?.length) say(`subjects: ${plan.subjects.length}`)

  const termTx = db.transaction(() => {
    for (const [i, t] of (plan.terms ?? []).entries()) {
      void i
      saveExamTerm({ name: t.name, name_ar: t.name_ar ?? null })
    }
  })
  termTx()

  // Students, placed into their class and section by name.
  let placed = 0
  let unplaced = 0
  const studentTx = db.transaction(() => {
    for (const row of plan.students ?? []) {
      const key = `${(row.class ?? '').toLowerCase()}|${(row.section ?? '').toLowerCase()}`
      const sectionId = sectionByName.get(key) ?? sectionByName.get(`${(row.class ?? '').toLowerCase()}|`) ?? null
      if (sectionId) placed++
      else unplaced++
      saveStudent({
        full_name: row.full_name,
        full_name_ar: row.full_name_ar || null,
        section_id: sectionId,
        dob: row.dob || null,
        gender: (row.gender as 'male' | 'female') || null,
        guardian_name: row.guardian_name || null,
        guardian_phone: row.guardian_phone || null,
        guardian_address: row.guardian_address || null,
        enrollment_date: row.enrollment_date || null,
        status: 'active',
      })
    }
  })
  studentTx()
  if (plan.students?.length) {
    say(`students: ${plan.students.length}${unplaced ? ` (${unplaced} with no class yet)` : ''}`)
  }

  const staffTx = db.transaction(() => {
    for (const row of plan.staff ?? []) {
      saveStaff({
        full_name: row.full_name,
        full_name_ar: row.full_name_ar || null,
        role: row.role || 'teacher',
        phone: row.phone || null,
        email: row.email || null,
        address: row.address || null,
        hire_date: row.hire_date || null,
        status: 'active',
      })
    }
  })
  staffTx()
  if (plan.staff?.length) say(`staff: ${plan.staff.length}`)

  return {
    school: plan.school.name ?? 'My School',
    classes: plan.classes?.length ?? 0,
    sections: sectionCount,
    subjects: plan.subjects?.length ?? 0,
    students: plan.students?.length ?? 0,
    staff: plan.staff?.length ?? 0,
  }
}
