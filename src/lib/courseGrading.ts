export interface CourseAssessment {
  id: number;
  course_id: number;
  title: string;
  max_score: number;
  is_attendance: boolean;
  sort_order: number;
}

export interface GradeRosterInput {
  enrollment_id: number;
  full_name: string;
  phone_number: string;
  telegram_id?: string;
  telegram_username: string | null;
  present_count: number;
  late_count: number;
}

export interface GradedStudentRow extends GradeRosterInput {
  scores: Record<number, number>; // assessment_id -> score
  totalScore: number;
  totalMax: number;
  percentage: number;
  letterGrade: string;
  passed: boolean;
  rank: number;
}

export function roundScore(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeLetterGrade(pct: number): string {
  if (pct >= 90) return "A+";
  if (pct >= 85) return "A";
  if (pct >= 80) return "A-";
  if (pct >= 75) return "B+";
  if (pct >= 70) return "B";
  if (pct >= 65) return "C+";
  if (pct >= 60) return "C";
  if (pct >= 50) return "D";
  return "F";
}

export function computeAttendanceScore(
  presentCount: number,
  lateCount: number,
  heldDaysCount: number,
  maxScore: number
): number {
  if (heldDaysCount <= 0 || maxScore <= 0) return 0;
  // Present = 1.0 credit, Late = 0.5 credit, capped at heldDaysCount
  const weightedDays = Math.min(
    heldDaysCount,
    Number(presentCount || 0) + Number(lateCount || 0) * 0.5
  );
  return roundScore((weightedDays / heldDaysCount) * maxScore);
}

/**
 * Computes each student's assessment scores, total, percentage, letter grade, and competition rank (1, 2, 2, 4...).
 */
export function buildGradedRoster(params: {
  assessments: CourseAssessment[];
  roster: GradeRosterInput[];
  rawScores: Array<{
    assessment_id: number;
    enrollment_id: number;
    score: number | string;
  }>;
  heldDaysCount: number;
}): GradedStudentRow[] {
  const { assessments, roster, rawScores, heldDaysCount } = params;

  const scoreMap = new Map<string, number>();
  for (const s of rawScores) {
    scoreMap.set(`${s.enrollment_id}:${s.assessment_id}`, Number(s.score || 0));
  }

  const totalMax = roundScore(
    assessments.reduce((acc, a) => acc + Number(a.max_score || 0), 0)
  );

  const computed = roster.map((student) => {
    const scores: Record<number, number> = {};
    let totalScore = 0;

    for (const a of assessments) {
      const maxS = Number(a.max_score || 0);
      const manualKey = `${student.enrollment_id}:${a.id}`;
      let val: number;
      if (a.is_attendance && !scoreMap.has(manualKey)) {
        val = computeAttendanceScore(
          student.present_count,
          student.late_count,
          heldDaysCount,
          maxS
        );
      } else {
        val = Math.min(maxS, Math.max(0, Number(scoreMap.get(manualKey) ?? 0)));
      }
      val = roundScore(val);
      scores[a.id] = val;
      totalScore += val;
    }

    totalScore = roundScore(totalScore);
    const percentage =
      totalMax > 0 ? roundScore((totalScore / totalMax) * 100) : 0;
    const letterGrade = computeLetterGrade(percentage);
    const passed = percentage >= 50;

    return {
      ...student,
      scores,
      totalScore,
      totalMax,
      percentage,
      letterGrade,
      passed,
      rank: 1,
    };
  });

  // Sort descending by totalScore to assign competition ranks (1, 2, 2, 4)
  const sortedForRank = [...computed].sort(
    (a, b) => b.totalScore - a.totalScore
  );
  let lastScore: number | null = null;
  let lastRank = 0;
  for (let i = 0; i < sortedForRank.length; i += 1) {
    const row = sortedForRank[i];
    if (lastScore === null || row.totalScore < lastScore) {
      lastRank = i + 1;
      lastScore = row.totalScore;
    }
    row.rank = lastRank;
  }

  return computed;
}
