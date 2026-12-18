import { csvEscape as escapeCsv } from "@/lib/csv";
import { audited } from "@/lib/adminAudit";
import { NextResponse } from "next/server";
import { ensureSchema, getSql } from "@/lib/db";
import { verifyCourseAccess } from "@/lib/courseAccess";
import { sendTelegramBotMessage } from "@/lib/telegramNotify";
import { toEthiopianDate } from "@/lib/ethiopianCalendar";
import {
  buildGradedRoster,
  CourseAssessment,
  GradeRosterInput,
  GradedStudentRow,
  roundScore,
} from "@/lib/courseGrading";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sortGradedRoster(
  rows: GradedStudentRow[],
  sort: string
): GradedStudentRow[] {
  const copy = [...rows];
  if (sort === "name") {
    copy.sort((a, b) => a.full_name.localeCompare(b.full_name));
  } else if (sort === "lowest") {
    copy.sort(
      (a, b) =>
        a.totalScore - b.totalScore || a.full_name.localeCompare(b.full_name)
    );
  } else {
    copy.sort(
      (a, b) => a.rank - b.rank || a.full_name.localeCompare(b.full_name)
    );
  }
  return copy;
}

async function loadCourseGradeData(courseId: number) {
  const sql = getSql();

  const courseRows = await sql`
    SELECT
      id,
      title,
      total_days,
      TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
      TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
      (SELECT COUNT(DISTINCT a.session_date)::int FROM course_attendance a WHERE a.course_id = spiritual_courses.id) AS held_days
    FROM spiritual_courses
    WHERE id = ${courseId}
    LIMIT 1
  `;

  if (courseRows.length === 0) {
    return null;
  }

  const course = courseRows[0];
  const heldDaysCount = Number(course.held_days || 0);

  const assessmentsRaw = await sql`
    SELECT id, course_id, title, max_score, is_attendance, sort_order
    FROM course_assessments
    WHERE course_id = ${courseId}
    ORDER BY sort_order ASC, id ASC
  `;

  const assessments: CourseAssessment[] = assessmentsRaw.map((a) => ({
    id: Number(a.id),
    course_id: Number(a.course_id),
    title: String(a.title),
    max_score: Number(a.max_score),
    is_attendance: Boolean(a.is_attendance),
    sort_order: Number(a.sort_order),
  }));

  const rosterRaw = await sql`
    SELECT
      e.id AS enrollment_id,
      e.full_name,
      e.phone_number,
      e.telegram_id,
      e.telegram_username,
      (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'present') AS present_count,
      (SELECT COUNT(*)::int FROM course_attendance a WHERE a.enrollment_id = e.id AND a.status = 'late') AS late_count
    FROM course_enrollments e
    WHERE e.course_id = ${courseId}
    ORDER BY e.full_name ASC
  `;

  const roster: GradeRosterInput[] = rosterRaw.map((r) => ({
    enrollment_id: Number(r.enrollment_id),
    full_name: String(r.full_name),
    phone_number: String(r.phone_number),
    telegram_id: r.telegram_id ? String(r.telegram_id) : undefined,
    telegram_username: r.telegram_username ? String(r.telegram_username) : null,
    present_count: Number(r.present_count || 0),
    late_count: Number(r.late_count || 0),
  }));

  const rawScoresRows = await sql`
    SELECT s.assessment_id, s.enrollment_id, s.score
    FROM course_scores s
    INNER JOIN course_assessments ca ON ca.id = s.assessment_id
    WHERE ca.course_id = ${courseId}
  `;

  const rawScores = rawScoresRows.map((s) => ({
    assessment_id: Number(s.assessment_id),
    enrollment_id: Number(s.enrollment_id),
    score: Number(s.score || 0),
  }));

  const gradedRoster = buildGradedRoster({
    assessments,
    roster,
    rawScores,
    heldDaysCount,
  });

  const totalMax = roundScore(
    assessments.reduce((acc, a) => acc + Number(a.max_score || 0), 0)
  );

  return {
    course,
    heldDaysCount,
    assessments,
    totalMax,
    gradedRoster,
  };
}

export async function GET(request: Request) {
  try {
    await ensureSchema();
    const { searchParams } = new URL(request.url);
    const courseId = Number(searchParams.get("courseId"));
    const format = searchParams.get("format") || "json";
    const sort = searchParams.get("sort") || "rank";

    if (!courseId || Number.isNaN(courseId)) {
      return NextResponse.json(
        { error: "Valid courseId is required" },
        { status: 400 }
      );
    }

    const auth = await verifyCourseAccess(request, courseId, "grades");
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const data = await loadCourseGradeData(courseId);
    if (!data) {
      return NextResponse.json({ error: "Course not found" }, { status: 404 });
    }

    const sortedRoster = sortGradedRoster(data.gradedRoster, sort);

    if (format === "csv") {
      const headers = [
        "Rank",
        "Full Name",
        "Phone",
        "Telegram",
        ...data.assessments.map((a) => `${a.title} (/${a.max_score})`),
        "Total",
        "Max",
        "Percentage",
        "Grade",
        "Status",
      ];

      const lines = [
        headers.map(escapeCsv).join(","),
        ...sortedRoster.map((row) =>
          [
            row.rank,
            row.full_name,
            row.phone_number,
            row.telegram_username ? `@${row.telegram_username}` : "",
            ...data.assessments.map((a) => row.scores[a.id] ?? 0),
            row.totalScore,
            row.totalMax,
            `${row.percentage}%`,
            row.letterGrade,
            row.passed ? "Pass" : "Fail",
          ]
            .map(escapeCsv)
            .join(",")
        ),
      ];

      const csvContent = "\uFEFF" + lines.join("\r\n");
      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="course-${courseId}-grades.csv"`,
        },
      });
    }

    if (format === "report") {
      const totalStudents = sortedRoster.length;
      const passedCount = sortedRoster.filter((r) => r.passed).length;
      const avgPct =
        totalStudents > 0
          ? roundScore(
              sortedRoster.reduce((acc, r) => acc + r.percentage, 0) /
                totalStudents
            )
          : 0;

      const ethStart = data.course.start_date
        ? toEthiopianDate(String(data.course.start_date))
        : null;
      const ethEnd = data.course.end_date
        ? toEthiopianDate(String(data.course.end_date))
        : null;

      const assessmentHeaders = data.assessments
        .map(
          (a) =>
            `<th>${escapeHtml(a.title)}<br/><span style="font-weight:normal;font-size:10px;color:#475569;">(${a.max_score}${a.is_attendance ? " · Auto" : ""})</span></th>`
        )
        .join("");

      const rowsHtml = sortedRoster
        .map((row) => {
          const assessmentCells = data.assessments
            .map((a) => `<td class="num">${row.scores[a.id] ?? 0}</td>`)
            .join("");
          return `
            <tr>
              <td class="num"><strong>${row.rank}</strong></td>
              <td>${escapeHtml(row.full_name)}</td>
              <td>${escapeHtml(row.phone_number)}</td>
              ${assessmentCells}
              <td class="num"><strong>${row.totalScore}</strong> / ${row.totalMax}</td>
              <td class="num">${row.percentage}%</td>
              <td class="center"><strong>${escapeHtml(row.letterGrade)}</strong></td>
              <td class="center">
                <span class="badge ${row.passed ? "pass" : "fail"}">
                  ${row.passed ? "አልፏል (Pass)" : "ወድቋል (Fail)"}
                </span>
              </td>
            </tr>
          `;
        })
        .join("");

      const html = `<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(data.course.title)} — የውጤት ሪፖርት</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 0; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    .title { font-size: 20px; font-weight: 800; margin: 0 0 4px 0; }
    .subtitle { font-size: 12px; color: #475569; margin: 0; }
    .stats { display: flex; gap: 14px; font-size: 12px; }
    .stat-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .center { text-align: center; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; }
    .pass { background: #dcfce7; color: #166534; }
    .fail { background: #fee2e2; color: #991b1b; }
    .print-btn { margin-bottom: 12px; padding: 8px 14px; background: #0f172a; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 700; }
    @media print { .print-btn { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <button class="print-btn" onclick="window.print()">🖨️ ፕሪንት / Save as PDF</button>
  <div class="header">
    <div>
      <h1 class="title">የትምህርት ውጤት መዝገብ — ${escapeHtml(data.course.title)}</h1>
      <p class="subtitle">
        እንዳኢየሱስ ግቢ ጉባኤ · ${ethStart ? `${ethStart.formatted}` : escapeHtml(data.course.start_date)} – ${ethEnd ? `${ethEnd.formatted}` : escapeHtml(data.course.end_date)} · የተካሄዱ ቀናት: ${data.heldDaysCount}
      </p>
    </div>
    <div class="stats">
      <div class="stat-box"><strong>ተማሪዎች:</strong> ${totalStudents}</div>
      <div class="stat-box"><strong>ያለፉ:</strong> ${passedCount} / ${totalStudents}</div>
      <div class="stat-box"><strong>አማካይ:</strong> ${avgPct}%</div>
      <div class="stat-box"><strong>ጠቅላላ ነጥብ:</strong> ${data.totalMax}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th class="num">ደረጃ</th>
        <th>ሙሉ ስም</th>
        <th>ስልክ</th>
        ${assessmentHeaders}
        <th class="num">ድምር</th>
        <th class="num">%</th>
        <th class="center">ግሬድ</th>
        <th class="center">ሁኔታ</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="10" class="center">ምንም ተማሪ የለም</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;

      return new NextResponse(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    return NextResponse.json({
      ok: true,
      course: data.course,
      heldDaysCount: data.heldDaysCount,
      assessments: data.assessments,
      totalMax: data.totalMax,
      gradedRoster: sortedRoster,
    });
  } catch (err) {
    console.error("GET /api/admin/courses/grades error:", err);
    return NextResponse.json(
      { error: "Failed to load course grades" },
      { status: 500 }
    );
  }
}

async function handlePOST(request: Request) {
  try {
    await ensureSchema();
    const sql = getSql();
    const body = await request.json();
    const action = String(body.action || "");

    let targetCourseId = Number(body.courseId || 0);
    if (
      (action === "update_assessment" || action === "delete_assessment") &&
      body.assessmentId
    ) {
      const aRows = await sql`
        SELECT course_id FROM course_assessments WHERE id = ${Number(body.assessmentId)} LIMIT 1
      `;
      const owner = Number(aRows[0]?.course_id);
      if (!owner || (targetCourseId && targetCourseId !== owner)) {
        return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
      }
      targetCourseId = owner;
    }

    const auth = await verifyCourseAccess(request, targetCourseId, "grades");
    if (!auth.authorized) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (action === "add_assessment") {
      const courseId = Number(body.courseId);
      const title = String(body.title || "").trim();
      const maxScore = Number(body.maxScore);
      const isAttendance = Boolean(body.isAttendance);

      if (!courseId || !title || Number.isNaN(maxScore) || maxScore <= 0) {
        return NextResponse.json(
          { error: "Valid courseId, title, and positive maxScore are required" },
          { status: 400 }
        );
      }

      const maxSortRows = await sql`
        SELECT COALESCE(MAX(sort_order), 0)::int AS max_sort
        FROM course_assessments
        WHERE course_id = ${courseId}
      `;
      const nextSort = Number(maxSortRows[0]?.max_sort || 0) + 1;

      const inserted = await sql`
        INSERT INTO course_assessments (course_id, title, max_score, is_attendance, sort_order)
        VALUES (${courseId}, ${title}, ${maxScore}, ${isAttendance}, ${nextSort})
        RETURNING *
      `;

      return NextResponse.json({ ok: true, assessment: inserted[0] });
    }

    if (action === "add_default_template") {
      const courseId = Number(body.courseId);
      if (!courseId) {
        return NextResponse.json(
          { error: "courseId is required" },
          { status: 400 }
        );
      }

      const maxSortRows = await sql`
        SELECT COALESCE(MAX(sort_order), 0)::int AS max_sort
        FROM course_assessments
        WHERE course_id = ${courseId}
      `;
      let sortOrder = Number(maxSortRows[0]?.max_sort || 0);

      const defaults = [
        { title: "ክትትል (Attendance)", maxScore: 10, isAttendance: true },
        { title: "የግል ስራ (Individual)", maxScore: 15, isAttendance: false },
        { title: "የቡድን ስራ (Group)", maxScore: 15, isAttendance: false },
        { title: "ማጠቃለያ ፈተና (Final Exam)", maxScore: 60, isAttendance: false },
      ];

      for (const item of defaults) {
        sortOrder += 1;
        await sql`
          INSERT INTO course_assessments (course_id, title, max_score, is_attendance, sort_order)
          VALUES (${courseId}, ${item.title}, ${item.maxScore}, ${item.isAttendance}, ${sortOrder})
        `;
      }

      return NextResponse.json({ ok: true });
    }

    if (action === "update_assessment") {
      const assessmentId = Number(body.assessmentId);
      const title = String(body.title || "").trim();
      const maxScore = Number(body.maxScore);
      const isAttendance = Boolean(body.isAttendance);

      if (!assessmentId || !title || Number.isNaN(maxScore) || maxScore <= 0) {
        return NextResponse.json(
          { error: "Valid assessmentId, title, and positive maxScore are required" },
          { status: 400 }
        );
      }

      await sql`
        UPDATE course_assessments
        SET title = ${title}, max_score = ${maxScore}, is_attendance = ${isAttendance}
        WHERE id = ${assessmentId} AND course_id = ${targetCourseId}
      `;

      return NextResponse.json({ ok: true });
    }

    if (action === "delete_assessment") {
      const assessmentId = Number(body.assessmentId);
      if (!assessmentId) {
        return NextResponse.json(
          { error: "assessmentId is required" },
          { status: 400 }
        );
      }

      await sql`
        DELETE FROM course_assessments
        WHERE id = ${assessmentId} AND course_id = ${targetCourseId}
      `;

      return NextResponse.json({ ok: true });
    }

    if (action === "save_scores") {
      const courseId = Number(body.courseId);
      const scores = Array.isArray(body.scores) ? body.scores : [];
      if (!courseId) {
        return NextResponse.json(
          { error: "courseId is required" },
          { status: 400 }
        );
      }

      const rows = [];
      const keys = new Set<string>();
      for (const entry of scores) {
        const enrollment = Number(entry?.enrollmentId);
        const assessment = Number(entry?.assessmentId);
        const score = Number(entry?.score);
        const key = `${enrollment}:${assessment}`;
        if (![enrollment, assessment].every(id => Number.isSafeInteger(id) && id > 0) ||
            entry?.score == null || !Number.isFinite(score) || keys.has(key)) {
          return NextResponse.json({ error: "Invalid or repeated score" }, { status: 400 });
        }
        keys.add(key);
        rows.push({ enrollment, assessment, score });
      }

      // Resolve both sides within the authorized course and write only a complete batch.
      const changed = await sql`
        WITH valid AS (
          SELECT a.id AS assessment_id, e.id AS enrollment_id,
            round(least(a.max_score, greatest(0, s.score)), 2) AS score
          FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
            AS s(enrollment bigint, assessment bigint, score numeric)
          JOIN course_assessments a ON a.id = s.assessment
          JOIN course_enrollments e ON e.id = s.enrollment AND e.course_id = a.course_id
          WHERE a.course_id = ${courseId}
        )
        INSERT INTO course_scores (assessment_id, enrollment_id, score)
        SELECT assessment_id, enrollment_id, score FROM valid
        WHERE (SELECT count(*) FROM valid) = ${rows.length}
        ON CONFLICT (assessment_id, enrollment_id)
        DO UPDATE SET score = EXCLUDED.score, updated_at = NOW()
        RETURNING id
      `;
      const saved = changed.length;
      if (saved !== rows.length) {
        return NextResponse.json({ error: "የኮርሱ መረጃ ተቀይሯል። ዝርዝሩን ያድሱ።" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, saved });
    }

    if (action === "notify_grades") {
      const courseId = Number(body.courseId);
      if (!courseId) {
        return NextResponse.json(
          { error: "courseId is required" },
          { status: 400 }
        );
      }

      const data = await loadCourseGradeData(courseId);
      if (!data) {
        return NextResponse.json(
          { error: "Course not found" },
          { status: 404 }
        );
      }

      const totalStudents = data.gradedRoster.length;
      let sent = 0;
      let failed = 0;

      for (const row of data.gradedRoster) {
        if (!row.telegram_id) {
          failed += 1;
          continue;
        }

        const breakdownLines = data.assessments
          .map(
            (a) =>
              `• ${escapeHtml(a.title)}: <b>${row.scores[a.id] ?? 0}</b> / ${a.max_score}`
          )
          .join("\n");

        const msg = [
          `📊 <b>የትምህርት ውጤት — ${escapeHtml(data.course.title)}</b>`,
          ``,
          `ሰላም <b>${escapeHtml(row.full_name)}</b>፣`,
          breakdownLines,
          ``,
          `🏆 <b>ጠቅላላ ውጤት:</b> ${row.totalScore} / ${row.totalMax} (${row.percentage}%)`,
          `📝 <b>ግሬድ:</b> ${escapeHtml(row.letterGrade)} (${row.passed ? "አልፏል / Pass ✅" : "ወድቋል / Fail ❌"})`,
          `🥇 <b>ደረጃ (Rank):</b> ${row.rank}ኛ / ${totalStudents}`,
        ].join("\n");

        const ok = await sendTelegramBotMessage(row.telegram_id, msg);
        if (ok) sent += 1;
        else failed += 1;
      }

      return NextResponse.json({ ok: true, sent, failed });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/admin/courses/grades error:", err);
    return NextResponse.json(
      { error: "Failed to process course grades action" },
      { status: 500 }
    );
  }
}

export const POST = audited("grade.action", handlePOST);
