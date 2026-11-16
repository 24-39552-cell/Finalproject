<?php
/**
 * sections.php — Section and class management (admin only for create/delete).
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$m    = $_SERVER['REQUEST_METHOD'];
$id   = isset($_GET['id']) ? (int)$_GET['id'] : 0;
$is_admin = $user['role'] === 'Administrator';
$uid = (int)$user['id'];
$ulabel = $user['full_name'];

function ensure_grade_subject_id(mysqli $db, string $grade, string $subject): int {
    $stmt = $db->prepare(
        "INSERT INTO grade_subjects (grade_level, subject_name)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)"
    );
    $stmt->bind_param('ss', $grade, $subject);
    $stmt->execute();
    $id = (int)$db->insert_id;
    $stmt->close();
    if ($id < 1) api_error('Could not add the subject to the selected grade level.');
    return $id;
}

if ($m === 'GET') {
    $rows = [];
    $res = $db->query("SELECT s.*, 
        (SELECT GROUP_CONCAT(DISTINCT gs.subject_name ORDER BY gs.subject_name SEPARATOR ', ')
         FROM section_subjects ss
         JOIN grade_subjects gs ON gs.id = ss.grade_subject_id
         WHERE ss.section_id = s.id AND gs.grade_level = s.grade_level) AS subject_names,
        (SELECT COUNT(*) FROM students st WHERE st.section_id = s.id AND st.is_active=1) AS active_students,
        (SELECT GROUP_CONCAT(DISTINCT u.full_name ORDER BY u.full_name) FROM teacher_sections ts JOIN users u ON u.id=ts.user_id WHERE ts.section_id=s.id AND ts.is_active=1) AS teachers,
        sch.day, sch.start_time, sch.late_after, sch.end_time
        FROM sections s 
        LEFT JOIN attendance_schedules sch ON sch.section_id = s.id
        ORDER BY s.name");

    $ts_query = $db->query("SELECT ts.section_id, ts.subject_name, ts.day, ts.start_time, ts.late_after, ts.end_time, u.full_name
                            FROM teacher_sections ts
                            JOIN users u ON u.id = ts.user_id
                            WHERE ts.is_active = 1");
    $ts_by_sec = [];
    if ($ts_query) {
        while ($ts_row = $ts_query->fetch_assoc()) {
            $ts_by_sec[(int)$ts_row['section_id']][] = $ts_row;
        }
    }

    while ($r = $res->fetch_assoc()) {
        $r['subjects'] = $r['subject_names']
            ? array_map('trim', explode(',', $r['subject_names']))
            : (trim((string)$r['subject_name']) !== '' ? [$r['subject_name']] : []);
        $sec_id = (int)$r['id'];
        $r['subject_schedules'] = [];
        $r['subject_teachers'] = [];
        if (isset($ts_by_sec[$sec_id])) {
            foreach ($ts_by_sec[$sec_id] as $ts_entry) {
                $sub = $ts_entry['subject_name'];
                if ($ts_entry['start_time'] && $ts_entry['late_after']) {
                    $r['subject_schedules'][$sub] = [
                        'day' => $ts_entry['day'] ?? 'Monday - Friday',
                        'start_time' => $ts_entry['start_time'],
                        'late_after' => $ts_entry['late_after'],
                        'end_time' => $ts_entry['end_time'] ?? null
                    ];
                }
                if ($ts_entry['full_name']) {
                    $r['subject_teachers'][$sub] = $ts_entry['full_name'];
                }
            }
        }
        $r['day'] = $r['day'] ?? 'Monday - Friday';
        $r['end_time'] = $r['end_time'] ?? null;
        $rows[] = $r;
    }
    json_out($rows);
}

if ($m === 'POST') {
    if (!$is_admin) api_error('Access denied.', 403);
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $name  = trim($b['name']         ?? '');
    $subject = trim($b['subject_name'] ?? '');
    $grade = trim($b['grade_level']  ?? '');
    $sy    = trim($b['school_year']  ?? '');
    if (!$name) api_error('Section name required.');
    $name_length = preg_match_all('/./us', $name, $name_chars);
    if ($name_length === false || $name_length > 100) api_error('Section name must be 100 characters or fewer.');
    if (!$grade) api_error('Grade level required.');
    $grade_length = preg_match_all('/./us', $grade, $grade_chars);
    if ($grade_length === false || $grade_length > 50) api_error('Grade level must be 50 characters or fewer.');
    $school_year_length = preg_match_all('/./us', $sy, $school_year_chars);
    if ($school_year_length === false || $school_year_length > 20) api_error('School year must be 20 characters or fewer.');
    if (!$subject) api_error('Subject name required.');
    $subject_length = preg_match_all('/./us', $subject, $subject_chars);
    if ($subject_length === false || $subject_length > 120) api_error('Subject name must be 120 characters or fewer.');
    $start = trim($b['start_time'] ?? '');
    $late  = trim($b['late_after'] ?? '');
    $end   = trim($b['end_time']   ?? '');
    $day   = trim($b['day'] ?? $b['days'] ?? 'Monday - Friday');
    if (($start === '') !== ($late === '')) api_error('Both schedule times are required.');
    if ($start !== '') {
        $time_pattern = '/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/';
        if (!preg_match($time_pattern, $start) || !preg_match($time_pattern, $late) || ($end !== '' && !preg_match($time_pattern, $end))) {
            api_error('Schedule times must be valid 24-hour values.');
        }
        if (substr($late, 0, 5) <= substr($start, 0, 5)) {
            api_error('Late cutoff time must be after the class start time.');
        }
        if ($end !== '' && substr($end, 0, 5) <= substr($late, 0, 5)) {
            api_error('Class end time must be after the late cutoff time.');
        }
        if (strlen($start) === 5) $start .= ':00';
        if (strlen($late) === 5) $late .= ':00';
        if ($end !== '' && strlen($end) === 5) $end .= ':00';
    }

    $db->begin_transaction();
    $grade_subject_id = ensure_grade_subject_id($db, $grade, $subject);
    $existing_stmt = $db->prepare(
        "SELECT id FROM sections
         WHERE LOWER(name) = LOWER(?) AND LOWER(grade_level) = LOWER(?) AND school_year = ?
         LIMIT 1 FOR UPDATE"
    );
    $existing_stmt->bind_param('sss', $name, $grade, $sy);
    $existing_stmt->execute();
    $existing = $existing_stmt->get_result()->fetch_assoc();
    $existing_stmt->close();
    if ($existing) {
        $new_id = (int)$existing['id'];
        $duplicate_stmt = $db->prepare(
            "SELECT 1
             FROM section_subjects ss
             JOIN grade_subjects gs ON gs.id = ss.grade_subject_id
             WHERE ss.section_id = ? AND gs.grade_level = ?
               AND LOWER(gs.subject_name) = LOWER(?) LIMIT 1"
        );
        $duplicate_stmt->bind_param('iss', $new_id, $grade, $subject);
        $duplicate_stmt->execute();
        $duplicate_subject = $duplicate_stmt->get_result()->fetch_assoc();
        $duplicate_stmt->close();
        if ($duplicate_subject) {
            $db->rollback();
            json_out(['ok' => true, 'id' => $new_id, 'section_created' => false, 'subject_added' => false]);
        }
        $mapping = $db->prepare(
            "INSERT IGNORE INTO section_subjects (section_id, grade_subject_id, subject_key)
             VALUES (?, ?, LOWER(?))"
        );
        $mapping->bind_param('iis', $new_id, $grade_subject_id, $subject);
        if (!$mapping->execute()) {
            $mapping->close();
            $db->rollback();
            api_error('Could not add the subject to this section.');
        }
        $subject_added = $mapping->affected_rows > 0;
        $mapping->close();
        if (!$subject_added) {
            $db->commit();
            json_out(['ok' => true, 'id' => $new_id, 'section_created' => false, 'subject_added' => false]);
        }
        if ($start !== '') {
            $c_stmt = $db->prepare(
                "SELECT ts.subject_name, ts.start_time, ts.late_after, ts.end_time, s.name AS section_name
                 FROM teacher_sections ts
                 JOIN sections s ON s.id = ts.section_id
                 WHERE ts.section_id = ? AND ts.is_active = 1
                   AND ts.start_time IS NOT NULL AND ts.late_after IS NOT NULL
                   AND LOWER(ts.subject_name) <> LOWER(?)"
            );
            $c_stmt->bind_param('is', $new_id, $subject);
            $c_stmt->execute();
            $c_res = $c_stmt->get_result();
            $n_start = substr($start, 0, 5);
            $n_end   = $end !== '' ? substr($end, 0, 5) : substr($late, 0, 5);
            while ($c_row = $c_res->fetch_assoc()) {
                $c_start = substr($c_row['start_time'], 0, 5);
                $c_end   = !empty($c_row['end_time']) ? substr($c_row['end_time'], 0, 5) : substr($c_row['late_after'], 0, 5);
                if ($n_start < $c_end && $c_start < $n_end) {
                    $sec_name = $c_row['section_name'];
                    $c_stmt->close();
                    $db->rollback();
                    api_error("Schedule conflict in {$sec_name}! The time {$n_start} – {$n_end} overlaps with the existing schedule for {$c_row['subject_name']} ({$c_start} – {$c_end}). Please choose a different time slot.", 409);
                }
            }
            $c_stmt->close();

            $schedule = $db->prepare("INSERT INTO attendance_schedules (section_id, day, start_time, late_after, end_time) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE day=VALUES(day), start_time=VALUES(start_time), late_after=VALUES(late_after), end_time=VALUES(end_time)");
            $schedule->bind_param('issss', $new_id, $day, $start, $late, $end);
            if (!$schedule->execute()) {
                $schedule->close();
                $db->rollback();
                api_error('Could not save the section schedule.');
            }
            $schedule->close();

            $ts_stmt = $db->prepare("INSERT INTO teacher_sections (user_id, section_id, subject_name, day, start_time, late_after, end_time, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE day=VALUES(day), start_time = VALUES(start_time), late_after = VALUES(late_after), end_time = VALUES(end_time), is_active = 1");
            $ts_stmt->bind_param('iisssss', $uid, $new_id, $subject, $day, $start, $late, $end);
            $ts_stmt->execute();
            $ts_stmt->close();
        }
        $db->commit();
        log_action($db, $uid, $ulabel, 'SUBJECT_ADDED', "$subject added to $name ($grade)");
        json_out(['ok' => true, 'id' => $new_id, 'section_created' => false, 'subject_added' => true], 200);
    }

    $stmt = $db->prepare("INSERT INTO sections (name, subject_name, grade_level, school_year, grade_subject_id) VALUES (?,?,?,?,?)");
    $stmt->bind_param('ssssi', $name, $subject, $grade, $sy, $grade_subject_id);
    if (!$stmt->execute()) {
        $error_code = $stmt->errno;
        $stmt->close();
        $db->rollback();
        if ($error_code === 1062) api_error('That section already exists for this grade level and school year.');
        api_error('Database error.');
    }
    $new_id = $db->insert_id;
    $stmt->close();
    $mapping = $db->prepare(
        "INSERT INTO section_subjects (section_id, grade_subject_id, subject_key)
         VALUES (?, ?, LOWER(?))"
    );
    $mapping->bind_param('iis', $new_id, $grade_subject_id, $subject);
    if (!$mapping->execute()) {
        $mapping->close();
        $db->rollback();
        api_error('Could not link the subject to this section.');
    }
    $mapping->close();
    if ($start !== '') {
        $schedule = $db->prepare("INSERT INTO attendance_schedules (section_id, day, start_time, late_after, end_time) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE day=VALUES(day), start_time=VALUES(start_time), late_after=VALUES(late_after), end_time=VALUES(end_time)");
        $schedule->bind_param('issss', $new_id, $day, $start, $late, $end);
        if (!$schedule->execute()) {
            $schedule->close();
            $db->rollback();
            api_error('Could not save the section schedule.');
        }
        $schedule->close();

        $ts_stmt = $db->prepare("INSERT INTO teacher_sections (user_id, section_id, subject_name, day, start_time, late_after, end_time, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE day=VALUES(day), start_time = VALUES(start_time), late_after = VALUES(late_after), end_time = VALUES(end_time), is_active = 1");
        $ts_stmt->bind_param('iisssss', $uid, $new_id, $subject, $day, $start, $late, $end);
        $ts_stmt->execute();
        $ts_stmt->close();
    }
    $db->commit();
    log_action($db, $uid, $ulabel, 'SECTION_CREATED', "$name ($subject)");
    if ($start !== '') {
        log_action($db, $uid, $ulabel, 'SETTINGS_UPDATED', "Schedule: day=$day, start=$start, late=$late, end=$end (section $new_id)");
    }
    json_out(['ok' => true, 'id' => $new_id], 201);
}

if ($m === 'PUT' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $name  = trim($b['name']        ?? '');
    $subject = trim($b['subject_name'] ?? '');
    $grade = trim($b['grade_level'] ?? '');
    $sy    = trim($b['school_year'] ?? '');
    if (!$name) api_error('Section name required.');
    $name_length = preg_match_all('/./us', $name, $name_chars);
    if ($name_length === false || $name_length > 100) api_error('Section name must be 100 characters or fewer.');
    if (!$grade) api_error('Grade level required.');
    $grade_length = preg_match_all('/./us', $grade, $grade_chars);
    if ($grade_length === false || $grade_length > 50) api_error('Grade level must be 50 characters or fewer.');
    $school_year_length = preg_match_all('/./us', $sy, $school_year_chars);
    if ($school_year_length === false || $school_year_length > 20) api_error('School year must be 20 characters or fewer.');
    if (!$subject) api_error('Subject name required.');
    $subject_length = preg_match_all('/./us', $subject, $subject_chars);
    if ($subject_length === false || $subject_length > 120) api_error('Subject name must be 120 characters or fewer.');
    $db->begin_transaction();
    $grade_subject_id = ensure_grade_subject_id($db, $grade, $subject);
    $assigned_subjects = $db->prepare(
        "SELECT ts.subject_name
         FROM teacher_sections ts
         WHERE ts.section_id = ?"
    );
    $assigned_subjects->bind_param('i', $id);
    $assigned_subjects->execute();
    $assigned_rows = $assigned_subjects->get_result();
    $allowed_assignment = $db->prepare(
        "SELECT 1 FROM grade_subjects
         WHERE grade_level = ? AND subject_name = ? LIMIT 1"
    );
    while ($assignment = $assigned_rows->fetch_assoc()) {
        $allowed_assignment->bind_param('ss', $grade, $assignment['subject_name']);
        $allowed_assignment->execute();
        if (!$allowed_assignment->get_result()->fetch_assoc()) {
            $assigned_subjects->close();
            $allowed_assignment->close();
            $db->rollback();
            api_error("Update this section's teacher assignments before changing to a grade that does not include their subjects.");
        }
    }
    $assigned_subjects->close();
    $allowed_assignment->close();
    $stmt = $db->prepare("UPDATE sections SET name=?, subject_name=?, grade_level=?, school_year=?, grade_subject_id=? WHERE id=?");
    $stmt->bind_param('ssssii', $name, $subject, $grade, $sy, $grade_subject_id, $id);
    if (!$stmt->execute()) {
        $stmt->close();
        $db->rollback();
        api_error('Could not update the section.');
    }
    $stmt->close();
    $cleanup = $db->prepare(
        "DELETE ss FROM section_subjects ss
         JOIN grade_subjects gs ON gs.id = ss.grade_subject_id
         WHERE ss.section_id = ? AND gs.grade_level <> ?"
    );
    $cleanup->bind_param('is', $id, $grade);
    if (!$cleanup->execute()) {
        $cleanup->close();
        $db->rollback();
        api_error('Could not update the section subject list.');
    }
    $cleanup->close();

    $preserve_assignments = $db->prepare(
        "INSERT IGNORE INTO section_subjects (section_id, grade_subject_id, subject_key)
         SELECT ts.section_id, gs.id, LOWER(gs.subject_name)
         FROM teacher_sections ts
         JOIN grade_subjects gs
           ON gs.grade_level = ? AND gs.subject_name = ts.subject_name
         WHERE ts.section_id = ?"
    );
    $preserve_assignments->bind_param('si', $grade, $id);
    if (!$preserve_assignments->execute()) {
        $preserve_assignments->close();
        $db->rollback();
        api_error('Could not preserve the section teacher subjects.');
    }
    $preserve_assignments->close();

    $mapping = $db->prepare(
        "INSERT IGNORE INTO section_subjects (section_id, grade_subject_id, subject_key)
         VALUES (?, ?, LOWER(?))"
    );
    $mapping->bind_param('iis', $id, $grade_subject_id, $subject);
    if (!$mapping->execute()) {
        $mapping->close();
        $db->rollback();
        api_error('Could not link the subject to this section.');
    }
    $mapping->close();
    $db->commit();
    log_action($db, $uid, $ulabel, 'SECTION_UPDATED', "$name ($subject)");
    json_out(['ok' => true]);
}

if ($m === 'DELETE' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $remove_subject = trim($_GET['subject_name'] ?? '');
    if ($remove_subject !== '') {
        $del_ss = $db->prepare("DELETE ss FROM section_subjects ss JOIN grade_subjects gs ON gs.id = ss.grade_subject_id WHERE ss.section_id = ? AND LOWER(gs.subject_name) = LOWER(?)");
        $del_ss->bind_param('is', $id, $remove_subject);
        $del_ss->execute();
        $del_ss->close();

        $del_ts = $db->prepare("DELETE FROM teacher_sections WHERE section_id = ? AND LOWER(subject_name) = LOWER(?)");
        $del_ts->bind_param('is', $id, $remove_subject);
        $del_ts->execute();
        $del_ts->close();

        log_action($db, $uid, $ulabel, 'SUBJECT_REMOVED', "$remove_subject removed from Section ID $id");
        json_out(['ok' => true]);
    }
    $db->query("DELETE FROM sections WHERE id=$id");
    log_action($db, $uid, $ulabel, 'SECTION_DELETED', "Section ID $id");
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
