import { neon } from "@neondatabase/serverless";

let schemaPromise: Promise<void> | null = null;

export function getSql() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is not configured.");
  }
  return neon(databaseUrl);
}

export async function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const sql = getSql();
      // A single transactional statement serializes cold starts. Once the
      // baseline is applied, new instances perform only a version check.
      await sql`
        DO $schema$
        BEGIN
          IF to_regclass('portal_schema_versions') IS NOT NULL THEN
            IF EXISTS (SELECT 1 FROM portal_schema_versions WHERE version = 1) THEN
              RETURN;
            END IF;
          END IF;
          PERFORM pg_advisory_xact_lock(hashtext('enda-eyesus-portal-schema'));
          CREATE TABLE IF NOT EXISTS portal_schema_versions (
            version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          IF EXISTS (SELECT 1 FROM portal_schema_versions WHERE version = 1) THEN
            RETURN;
          END IF;

        CREATE TABLE IF NOT EXISTS academic_profiles (
          id SERIAL PRIMARY KEY,
          telegram_id TEXT UNIQUE NOT NULL,
          telegram_username TEXT,
          full_name TEXT NOT NULL,
          phone_number TEXT NOT NULL,
          gender TEXT NOT NULL,
          academic_year TEXT NOT NULL,
          college TEXT NOT NULL,
          college_other TEXT,
          department TEXT NOT NULL,
          residence TEXT NOT NULL,
          dorm_info TEXT,
          service_role TEXT NOT NULL,
          service_dept TEXT NOT NULL,
          service_dept_other TEXT,
          cgpa_range TEXT NOT NULL,
          challenges JSONB NOT NULL DEFAULT '[]'::jsonb,
          challenge_other TEXT,
          support_needs JSONB NOT NULL DEFAULT '[]'::jsonb,
          support_other TEXT,
          can_help_with TEXT,
          additional_notes TEXT,
          is_red_flag BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_academic_profiles_year
        ON academic_profiles (academic_year);

        CREATE INDEX IF NOT EXISTS idx_academic_profiles_service_dept
        ON academic_profiles (service_dept);

        CREATE INDEX IF NOT EXISTS idx_academic_profiles_red_flag
        ON academic_profiles (is_red_flag);

        CREATE TABLE IF NOT EXISTS department_access (
          id SERIAL PRIMARY KEY,
          department TEXT UNIQUE NOT NULL,
          access_token TEXT UNIQUE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS spiritual_courses (
          id SERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          total_days INTEGER NOT NULL DEFAULT 14,
          start_date DATE NOT NULL,
          end_date DATE NOT NULL,
          class_time TEXT NOT NULL DEFAULT '17:30',
          grace_minutes INTEGER NOT NULL DEFAULT 15,
          early_minutes INTEGER NOT NULL DEFAULT 60,
          duration_minutes INTEGER NOT NULL DEFAULT 90,
          class_days JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
          enroll_code TEXT UNIQUE NOT NULL,
          active_session_code TEXT,
          active_session_date DATE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE spiritual_courses
        ADD COLUMN IF NOT EXISTS class_days JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb;

        ALTER TABLE spiritual_courses
        ADD COLUMN IF NOT EXISTS early_minutes INTEGER NOT NULL DEFAULT 60;

        ALTER TABLE spiritual_courses
        ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 90;

        CREATE TABLE IF NOT EXISTS course_enrollments (
          id SERIAL PRIMARY KEY,
          course_id INTEGER NOT NULL REFERENCES spiritual_courses(id) ON DELETE CASCADE,
          telegram_id TEXT NOT NULL,
          telegram_username TEXT,
          full_name TEXT NOT NULL,
          phone_number TEXT NOT NULL,
          badge_token TEXT UNIQUE NOT NULL,
          enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (course_id, telegram_id)
        );

        CREATE TABLE IF NOT EXISTS course_attendance (
          id SERIAL PRIMARY KEY,
          course_id INTEGER NOT NULL REFERENCES spiritual_courses(id) ON DELETE CASCADE,
          enrollment_id INTEGER NOT NULL REFERENCES course_enrollments(id) ON DELETE CASCADE,
          session_date DATE NOT NULL,
          status TEXT NOT NULL,
          checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          method TEXT NOT NULL DEFAULT 'qr',
          UNIQUE (course_id, enrollment_id, session_date)
        );

        CREATE INDEX IF NOT EXISTS idx_course_attendance_course_date
        ON course_attendance (course_id, session_date);

        CREATE TABLE IF NOT EXISTS course_assessments (
          id SERIAL PRIMARY KEY,
          course_id INTEGER NOT NULL REFERENCES spiritual_courses(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          max_score NUMERIC(6,2) NOT NULL DEFAULT 10,
          is_attendance BOOLEAN NOT NULL DEFAULT FALSE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS course_scores (
          id SERIAL PRIMARY KEY,
          assessment_id INTEGER NOT NULL REFERENCES course_assessments(id) ON DELETE CASCADE,
          enrollment_id INTEGER NOT NULL REFERENCES course_enrollments(id) ON DELETE CASCADE,
          score NUMERIC(6,2) NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (assessment_id, enrollment_id)
        );

        CREATE TABLE IF NOT EXISTS course_staff (
          id SERIAL PRIMARY KEY,
          course_id INTEGER NOT NULL REFERENCES spiritual_courses(id) ON DELETE CASCADE,
          telegram_username TEXT NOT NULL,
          telegram_id TEXT,
          role TEXT NOT NULL CHECK (role IN ('attendance', 'grades', 'approvals', 'both')),
          added_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (course_id, telegram_username)
        );

        ALTER TABLE spiritual_courses
        ADD COLUMN IF NOT EXISTS course_round INTEGER NOT NULL DEFAULT 1;

        ALTER TABLE spiritual_courses
        ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT FALSE;

        ALTER TABLE course_enrollments
        ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved';
        CREATE INDEX IF NOT EXISTS idx_enrollments_telegram_id ON course_enrollments (telegram_id, id);
        CREATE INDEX IF NOT EXISTS idx_course_staff_telegram_id ON course_staff (telegram_id);
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'course_staff'::regclass AND conname = 'course_staff_role_check'
            AND pg_get_constraintdef(oid) LIKE '%approvals%'
        ) THEN
          ALTER TABLE course_staff DROP CONSTRAINT IF EXISTS course_staff_role_check;
          ALTER TABLE course_staff ADD CONSTRAINT course_staff_role_check
            CHECK (role IN ('attendance', 'grades', 'approvals', 'both'));
        END IF;
        CREATE TABLE IF NOT EXISTS portal_admin_events (
          id BIGSERIAL PRIMARY KEY,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          course_id BIGINT,
          target_id BIGINT,
          status INTEGER NOT NULL,
          duration_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_portal_admin_events_created ON portal_admin_events (created_at);
        INSERT INTO portal_schema_versions (version) VALUES (1);
        END
        $schema$
      `;
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}
