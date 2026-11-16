<?php
/**
 * schedule.php — Read schedules and let teachers update their assigned classes.
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$m   = $_SERVER['REQUEST_METHOD'];
$uid = (int)$user['id'];
$ulabel = $user['full_name'];
$is_admin = $user['role'] === 'Administrator';
$sec_id = isset($_GET['section_id']) ? (int)$_GET['section_id'] : 0;

if ($m === 'GET') {
    $rows = [];
    if ($is_admin) {
        $res = $db->query("SELECT sch.*, s.name AS section_name,
                                  (SELECT GROUP_CONCAT(DISTINCT gs.subject_name ORDER BY gs.subject_name SEPARATOR ', ')
                                   FROM section_subjects ss
                                   JOIN grade_subjects gs ON gs.id = ss.grade_subject_id
                                   WHERE ss.section_id = s.id AND gs.grade_level = s.grade_level) AS subject_name
                           FROM attendance_schedules sch
                           JOIN sections s ON s.id = sch.section_id
                           ORDER BY s.name");
    } else {
        $stmt = $db->prepare("SELECT ts.id AS assignment_id, ts.section_id, s.name AS section_name, s.grade_level,
                                     ts.subject_name,
                                     COALESCE(ts.day, sch.day, 'Monday - Friday') AS day,
                                     COALESCE(ts.start_time, sch.start_time) AS start_time,
                                     COALESCE(ts.late_after, sch.late_after) AS late_after,
                                     COALESCE(ts.end_time, sch.end_time) AS end_time
                              FROM teacher_sections ts
                              JOIN sections s ON s.id = ts.section_id
                              LEFT JOIN attendance_schedules sch ON sch.section_id = ts.section_id
                              WHERE ts.user_id = ? AND ts.is_active = 1
                              ORDER BY s.name, ts.subject_name");
        $stmt->bind_param('i', $uid);
        $stmt->execute();
        $res = $stmt->get_result();
    }
    while ($r = $res->fetch_assoc()) $rows[] = $r;
    if (!$is_admin) $stmt->close();
    json_out($rows);
}

if ($m === 'PUT') {
    if (!$is_admin) api_error('Only administrators can change schedules.', 403);

    $b        = json_decode(file_get_contents('php://input'), true) ?? [];
    $sec_id   = isset($b['section_id']) && $b['section_id'] !== '' && $b['section_id'] !== null ? (int)$b['section_id'] : null;
    $subj     = trim($b['subject_name'] ?? '');
    $day      = trim($b['day'] ?? $b['days'] ?? 'Monday - Friday');
    $start    = trim($b['start_time'] ?? '');
    $late     = trim($b['late_after'] ?? '');
    $end      = trim($b['end_time'] ?? '');
    if ($sec_id === null || $sec_id <= 0) api_error('A section-specific schedule is required.');
    if (!$start || !$late || !$end) api_error('start_time, late_after, and end_time required.');
    $time_pattern = '/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/';
    if (!preg_match($time_pattern, $start) || !preg_match($time_pattern, $late) || !preg_match($time_pattern, $end)) {
        api_error('Times must be valid 24-hour values.');
    }
    if (substr($late, 0, 5) <= substr($start, 0, 5)) api_error('Late cutoff time must be after the class start time.');
    if (substr($end, 0, 5) <= substr($late, 0, 5)) api_error('Class end time must be after the late cutoff time.');

    $n_start = substr($start, 0, 5);
    $n_late  = substr($late, 0, 5);
    $n_end   = substr($end, 0, 5);

    // Check for time conflicts with other subjects in the same section
    $conflict_stmt = $db->prepare(
        "SELECT ts.subject_name, ts.start_time, ts.late_after, ts.end_time, ts.day, s.name AS section_name
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         WHERE ts.section_id = ? AND ts.is_active = 1
           AND ts.start_time IS NOT NULL AND ts.late_after IS NOT NULL
           AND LOWER(ts.subject_name) <> LOWER(?)"
    );
    $conflict_stmt->bind_param('is', $sec_id, $subj);
    $conflict_stmt->execute();
    $c_res = $conflict_stmt->get_result();
    while ($c_row = $c_res->fetch_assoc()) {
        $c_start = substr($c_row['start_time'], 0, 5);
        $c_end   = !empty($c_row['end_time']) ? substr($c_row['end_time'], 0, 5) : substr($c_row['late_after'], 0, 5);
        if ($n_start < $c_end && $c_start < $n_end) {
            $sec_name = $c_row['section_name'];
            $conflict_stmt->close();
            api_error("Schedule conflict in {$sec_name}! The time {$n_start} – {$n_end} overlaps with the existing schedule for {$c_row['subject_name']} ({$c_start} – {$c_end}). Please choose a different time slot.", 409);
        }
    }
    $conflict_stmt->close();

    // Check if the assigned teacher for this subject has a conflict with their other classes
    if ($subj !== '') {
        $t_stmt = $db->prepare(
            "SELECT ts.user_id, u.full_name
             FROM teacher_sections ts
             JOIN users u ON u.id = ts.user_id
             WHERE ts.section_id = ? AND LOWER(ts.subject_name) = LOWER(?) AND ts.is_active = 1
             LIMIT 1"
        );
        $t_stmt->bind_param('is', $sec_id, $subj);
        $t_stmt->execute();
        $teacher = $t_stmt->get_result()->fetch_assoc();
        $t_stmt->close();

        if ($teacher) {
            $tc_stmt = $db->prepare(
                "SELECT s.name AS section_name, ts.subject_name, ts.start_time, ts.late_after, ts.end_time
                 FROM teacher_sections ts
                 JOIN sections s ON s.id = ts.section_id
                 WHERE ts.user_id = ? AND ts.is_active = 1
                   AND ts.start_time IS NOT NULL AND ts.late_after IS NOT NULL
                   AND (ts.section_id <> ? OR LOWER(ts.subject_name) <> LOWER(?))"
            );
            $tc_stmt->bind_param('iis', $teacher['user_id'], $sec_id, $subj);
            $tc_stmt->execute();
            $tc_res = $tc_stmt->get_result();
            while ($tc_row = $tc_res->fetch_assoc()) {
                $tc_start = substr($tc_row['start_time'], 0, 5);
                $tc_end   = !empty($tc_row['end_time']) ? substr($tc_row['end_time'], 0, 5) : substr($tc_row['late_after'], 0, 5);
                if ($n_start < $tc_end && $tc_start < $n_end) {
                    $tc_stmt->close();
                    api_error("Teacher schedule conflict! Teacher {$teacher['full_name']} is already scheduled for {$tc_row['subject_name']} in {$tc_row['section_name']} ({$tc_start} – {$tc_end}). A teacher cannot teach multiple classes at the same time.", 409);
                }
            }
            $tc_stmt->close();
        }
    }

    if (strlen($start) === 5) $start .= ':00';
    if (strlen($late) === 5)  $late .= ':00';
    if (strlen($end) === 5)   $end .= ':00';

    if ($subj !== '') {
        $ts_stmt = $db->prepare("INSERT INTO teacher_sections (user_id, section_id, subject_name, day, start_time, late_after, end_time, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE day = VALUES(day), start_time = VALUES(start_time), late_after = VALUES(late_after), end_time = VALUES(end_time), is_active = 1");
        $ts_stmt->bind_param('iisssss', $uid, $sec_id, $subj, $day, $start, $late, $end);
        $ts_stmt->execute();
        $ts_stmt->close();
    }

    $stmt = $db->prepare("INSERT INTO attendance_schedules (section_id, day, start_time, late_after, end_time) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE day=VALUES(day), start_time=VALUES(start_time), late_after=VALUES(late_after), end_time=VALUES(end_time)");
    $stmt->bind_param('issss', $sec_id, $day, $start, $late, $end);
    $stmt->execute();
    $stmt->close();
    log_action($db, $uid, $ulabel, 'SETTINGS_UPDATED', "Schedule: day=$day, start=$start, late=$late, end=$end (section $sec_id" . ($subj ? " - $subj" : "") . ")");
    json_out(['ok' => true]);
}

if ($m === 'DELETE') {
    if (!$is_admin) api_error('Only administrators can remove schedules.', 403);
    if ($sec_id <= 0) api_error('A section-specific schedule is required.', 400);

    $subj = trim($_GET['subject_name'] ?? '');
    if ($subj !== '') {
        $stmt = $db->prepare("UPDATE teacher_sections SET start_time = NULL, late_after = NULL, end_time = NULL WHERE section_id = ? AND LOWER(subject_name) = LOWER(?)");
        $stmt->bind_param('is', $sec_id, $subj);
        $stmt->execute();
        $stmt->close();
        log_action($db, $uid, $ulabel, 'SETTINGS_UPDATED', "Removed schedule for section $sec_id ($subj)");
        json_out(['ok' => true]);
    }

    $stmt = $db->prepare("DELETE FROM attendance_schedules WHERE section_id = ?");
    $stmt->bind_param('i', $sec_id);
    $stmt->execute();
    $stmt->close();
    log_action($db, $uid, $ulabel, 'SETTINGS_UPDATED', "Removed schedule override for section $sec_id");
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
