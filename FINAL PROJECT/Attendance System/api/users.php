<?php
/**
 * users.php — Manage Administrator and Teacher accounts.
 * Admin-only account management.
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$m    = $_SERVER['REQUEST_METHOD'];
$id   = isset($_GET['id']) ? (int)$_GET['id'] : 0;
$act  = $_GET['action'] ?? '';
$is_admin = $user['role'] === 'Administrator';
$uid  = (int)$user['id'];
$ulabel = $user['full_name'];

function normalize_teacher_assignments(mysqli $db, array $assignments, int $user_id = 0): array {
    $normalized = [];
    $seen = [];
    $section_stmt = $db->prepare("SELECT id, grade_level FROM sections WHERE id = ?");
    $subject_stmt = $db->prepare(
        "SELECT 1
         FROM section_subjects ss
         JOIN grade_subjects gs ON gs.id = ss.grade_subject_id
         JOIN sections s ON s.id = ss.section_id
         WHERE ss.section_id = ? AND gs.grade_level = s.grade_level
           AND gs.subject_name = ? LIMIT 1"
    );
    foreach ($assignments as $assignment) {
        if (!is_array($assignment)) api_error('Invalid teacher assignment.');
        $section_id = (int)($assignment['section_id'] ?? 0);
        $subject = trim((string)($assignment['subject_name'] ?? ''));
        $start = trim((string)($assignment['start_time'] ?? ''));
        $late = trim((string)($assignment['late_after'] ?? ''));
        $end = trim((string)($assignment['end_time'] ?? ''));
        $day = trim((string)($assignment['day'] ?? 'Monday - Friday'));
        if ($section_id < 1 || $subject === '' || strlen($subject) > 120) {
            api_error('Each assignment needs a section and subject name.');
        }
        if ($assignment['legacy'] ?? false) {
            $start = $start ?: null;
            $late = $late ?: null;
            $end = $end ?: null;
        } else {
            if (!preg_match('/^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$/', $start)
                || !preg_match('/^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$/', $late)
                || ($end !== '' && !preg_match('/^(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?$/', $end))) {
                api_error('Each assignment needs valid start and late times.');
            }
            $start = strlen($start) === 5 ? $start . ':00' : $start;
            $late = strlen($late) === 5 ? $late . ':00' : $late;
            if ($late <= $start) api_error('The late time must be after the start time.');
            if ($end !== '') {
                $end = strlen($end) === 5 ? $end . ':00' : $end;
                if ($end <= $late) api_error('The end time must be after the late cutoff time.');
            } else {
                $end = null;
            }
        }

        $section_stmt->bind_param('i', $section_id);
        $section_stmt->execute();
        $section = $section_stmt->get_result()->fetch_assoc();
        if (!$section) api_error('An assigned section does not exist.');

        $subject_stmt->bind_param('is', $section_id, $subject);
        $subject_stmt->execute();
        if (!$subject_stmt->get_result()->fetch_assoc()) {
            api_error("Choose a subject that is added to the assigned section.");
        }

        $key = $section_id . '|' . strtolower($subject);
        if (isset($seen[$key])) api_error('Duplicate section and subject assignments are not allowed.');
        $seen[$key] = true;
        $normalized[] = [
            'section_id' => $section_id,
            'subject_name' => $subject,
            'day' => $day,
            'start_time' => $start,
            'late_after' => $late,
            'end_time' => $end,
        ];
    }
    $section_stmt->close();
    $subject_stmt->close();

    // Helper: parse days string into array of day names
    $parse_days = function (string $val): array {
        if ($val === '' || $val === null) return ['Monday','Tuesday','Wednesday','Thursday','Friday'];
        $lc = strtolower($val);
        if (str_contains($lc, 'monday - sunday') || str_contains($lc, 'monday to sunday')) {
            return ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
        }
        if (str_contains($lc, 'monday - friday') || str_contains($lc, 'monday to friday')) {
            return ['Monday','Tuesday','Wednesday','Thursday','Friday'];
        }
        $all = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
        $found = [];
        foreach ($all as $day) { if (str_contains($lc, strtolower($day))) $found[] = $day; }
        return $found ?: ['Monday','Tuesday','Wednesday','Thursday','Friday'];
    };
    $days_overlap = function (string $d1, string $d2) use ($parse_days): bool {
        if (!$d1 || !$d2) return true;
        $a = $parse_days($d1);
        $b = $parse_days($d2);
        return !empty(array_intersect($a, $b));
    };

    // Check conflicts pairwise among this teacher's submitted assignments
    $count = count($normalized);
    for ($i = 0; $i < $count; $i++) {
        $a1 = $normalized[$i];
        if (!$a1['start_time'] || !$a1['late_after']) continue;
        $s1 = substr($a1['start_time'], 0, 5);
        $e1 = !empty($a1['end_time']) ? substr($a1['end_time'], 0, 5) : substr($a1['late_after'], 0, 5);
        for ($j = $i + 1; $j < $count; $j++) {
            $a2 = $normalized[$j];
            if (!$a2['start_time'] || !$a2['late_after']) continue;
            $s2 = substr($a2['start_time'], 0, 5);
            $e2 = !empty($a2['end_time']) ? substr($a2['end_time'], 0, 5) : substr($a2['late_after'], 0, 5);
            if (!$days_overlap($a1['day'] ?? 'Monday - Friday', $a2['day'] ?? 'Monday - Friday')) continue;
            if ($s1 < $e2 && $s2 < $e1) {
                if ($a1['section_id'] === $a2['section_id']) {
                    api_error("Schedule conflict! {$a1['subject_name']} ({$s1} – {$e1}) overlaps with {$a2['subject_name']} ({$s2} – {$e2}). Please choose different time slots.", 409);
                } else {
                    api_error("Teacher schedule conflict! {$a1['subject_name']} ({$s1} – {$e1}) overlaps with {$a2['subject_name']} ({$s2} – {$e2}). A teacher cannot be scheduled for multiple classes at the same time.", 409);
                }
            }
        }
    }

    // Build a set of submitted subject keys for exclusion in DB conflict check
    $submitted_keys = [];
    foreach ($normalized as $a) {
        $submitted_keys[((int)$a['section_id']) . '|' . strtolower($a['subject_name'])] = true;
    }

    // Check conflicts against existing active schedules of other subjects in each assigned section
    $sec_conflict_stmt = $db->prepare(
        "SELECT ts.subject_name, ts.start_time, ts.late_after, ts.end_time, ts.day, ts.user_id, s.name AS section_name
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         WHERE ts.section_id = ? AND ts.is_active = 1
           AND ts.start_time IS NOT NULL AND ts.late_after IS NOT NULL
           AND LOWER(ts.subject_name) <> LOWER(?)
           AND (? = 0 OR ts.user_id <> ?)
           AND ts.user_id <> 1"
    );
    foreach ($normalized as $a) {
        if (!$a['start_time'] || !$a['late_after']) continue;
        $ns = substr($a['start_time'], 0, 5);
        $ne = !empty($a['end_time']) ? substr($a['end_time'], 0, 5) : substr($a['late_after'], 0, 5);
        $sec_conflict_stmt->bind_param('isii', $a['section_id'], $a['subject_name'], $user_id, $user_id);
        $sec_conflict_stmt->execute();
        $c_res = $sec_conflict_stmt->get_result();
        while ($c_row = $c_res->fetch_assoc()) {
            // Skip subjects that are part of this submission (already checked pairwise)
            $c_key = ((int)$a['section_id']) . '|' . strtolower(trim($c_row['subject_name']));
            if (isset($submitted_keys[$c_key])) continue;
            $cs = substr($c_row['start_time'], 0, 5);
            $ce = !empty($c_row['end_time']) ? substr($c_row['end_time'], 0, 5) : substr($c_row['late_after'], 0, 5);
            if (!$days_overlap($a['day'] ?? 'Monday - Friday', $c_row['day'] ?? 'Monday - Friday')) continue;
            if ($ns < $ce && $cs < $ne) {
                $sec_name = $c_row['section_name'];
                $sec_conflict_stmt->close();
                api_error("Schedule conflict in {$sec_name}! {$a['subject_name']} ({$ns} – {$ne}) overlaps with the existing schedule for {$c_row['subject_name']} ({$cs} – {$ce}). Please choose a different time slot.", 409);
            }
        }
    }
    $sec_conflict_stmt->close();

    return $normalized;
}

function save_teacher_assignments(mysqli $db, int $user_id, array $assignments): void {
    $deactivate = $db->prepare("UPDATE teacher_sections SET is_active = 0 WHERE user_id = ?");
    $deactivate->bind_param('i', $user_id);
    if (!$deactivate->execute()) api_error('Could not update teacher assignments.');
    $deactivate->close();

    $upsert = $db->prepare(
        "INSERT INTO teacher_sections (user_id, section_id, subject_name, day, start_time, late_after, end_time, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE day = VALUES(day), start_time = VALUES(start_time), late_after = VALUES(late_after), end_time = VALUES(end_time), is_active = 1"
    );
    foreach ($assignments as $assignment) {
        $section_id = (int)$assignment['section_id'];
        $subject_name = $assignment['subject_name'];
        $day = $assignment['day'] ?? 'Monday - Friday';
        $start_time = $assignment['start_time'];
        $late_after = $assignment['late_after'];
        $end_time = $assignment['end_time'] ?? null;
        $upsert->bind_param(
            'iisssss',
            $user_id,
            $section_id,
            $subject_name,
            $day,
            $start_time,
            $late_after,
            $end_time
        );
        if (!$upsert->execute()) api_error('Could not save teacher assignments.');
    }
    $upsert->close();
}

if ($m === 'GET' && !$id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $role_filter = $_GET['role'] ?? '';
    $q = $_GET['q'] ?? '';
    $where = ['1=1'];
    $types = '';
    $params = [];
    if ($role_filter) {
        $where[] = 'u.role = ?';
        $types  .= 's';
        $params[] = $role_filter;
    }
    if ($q) {
        $qlike = "%$q%";
        $where[] = '(u.full_name LIKE ? OR u.email LIKE ? OR u.username LIKE ?)';
        $types  .= 'sss';
        $params[] = $qlike; $params[] = $qlike; $params[] = $qlike;
    }
    $sql = "SELECT u.id, u.username, u.email, u.full_name, u.role, u.is_active, u.created_at,
                   MIN(ts.section_id) AS section_id,
                   GROUP_CONCAT(DISTINCT s.name ORDER BY s.name SEPARATOR ', ') AS sections,
                   GROUP_CONCAT(DISTINCT ts.subject_name ORDER BY ts.subject_name SEPARATOR ', ') AS subjects
            FROM users u
            LEFT JOIN teacher_sections ts ON ts.user_id = u.id AND ts.is_active = 1
            LEFT JOIN sections s ON s.id = ts.section_id
            WHERE " . implode(' AND ', $where) . "
            GROUP BY u.id ORDER BY u.full_name";
    if ($types) {
        $stmt = $db->prepare($sql);
        $stmt->bind_param($types, ...$params);
        $stmt->execute();
        $res = $stmt->get_result();
    } else {
        $res = $db->query($sql);
    }
    $rows = [];
    while ($r = $res->fetch_assoc()) $rows[] = $r;
    json_out($rows);
}

if ($m === 'GET' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $stmt = $db->prepare("SELECT u.id, u.username, u.email, u.full_name, u.role, u.is_active,
                                 MIN(ts.section_id) AS section_id,
                                 GROUP_CONCAT(DISTINCT s.name ORDER BY s.name SEPARATOR ', ') AS sections,
                                 GROUP_CONCAT(DISTINCT ts.subject_name ORDER BY ts.subject_name SEPARATOR ', ') AS subjects
                          FROM users u
                          LEFT JOIN teacher_sections ts ON ts.user_id = u.id AND ts.is_active = 1
                          LEFT JOIN sections s ON s.id = ts.section_id
                          WHERE u.id = ?
                          GROUP BY u.id");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row) api_error('User not found.', 404);
    $assignments = $db->prepare(
        "SELECT ts.id, ts.section_id, s.name AS section_name, ts.subject_name,
                COALESCE(ts.day, sc.day, 'Monday - Friday') AS day,
                COALESCE(ts.start_time, sc.start_time) AS start_time,
                COALESCE(ts.late_after, sc.late_after) AS late_after,
                COALESCE(ts.end_time, sc.end_time) AS end_time
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         LEFT JOIN attendance_schedules sc ON sc.section_id = ts.section_id
         WHERE ts.user_id = ? AND ts.is_active = 1 ORDER BY s.name, ts.subject_name"
    );
    $assignments->bind_param('i', $id);
    $assignments->execute();
    $assignment_rows = $assignments->get_result();
    $row['assignments'] = [];
    while ($assignment = $assignment_rows->fetch_assoc()) $row['assignments'][] = $assignment;
    $assignments->close();
    json_out($row);
}

if ($m === 'POST') {
    if (!$is_admin) api_error('Access denied.', 403);
    $b    = json_decode(file_get_contents('php://input'), true) ?? [];
    $name = trim($b['full_name']  ?? '');
    $email= trim($b['email']      ?? '');
    $uname= trim($b['username']   ?? '');
    $role = $b['role']            ?? 'Teacher';
    $pass = $b['password']        ?? '';
    $assignments = $b['assignments'] ?? null;
    if ($assignments !== null && !is_array($assignments)) api_error('Invalid teacher assignments.');
    if ($assignments === null) {
        $secs = $b['section_ids'] ?? (!empty($b['section_id']) ? [$b['section_id']] : []);
        if (!is_array($secs)) api_error('Invalid section assignment.');
        $assignments = [];
        foreach ($secs as $section_id) {
            $section_id = (int)$section_id;
            $section = $db->prepare(
                "SELECT s.subject_name, sc.start_time, sc.late_after
                 FROM sections s LEFT JOIN attendance_schedules sc ON sc.section_id = s.id
                 WHERE s.id = ?"
            );
            $section->bind_param('i', $section_id);
            $section->execute();
            $values = $section->get_result()->fetch_assoc();
            $section->close();
            if ($values) $assignments[] = [
                'section_id' => $section_id,
                'subject_name' => $values['subject_name'] ?: 'General',
                'start_time' => $values['start_time'],
                'late_after' => $values['late_after'],
                'legacy' => true,
            ];
        }
    }
    $assignments = normalize_teacher_assignments($db, $assignments, 0);

    if (!$name)  api_error('Full name required.');
    if (!$email) api_error('Email required.');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) api_error('Invalid email.');
    if (!in_array($role, ['Administrator','Teacher'])) api_error('Invalid role.');
    if (strlen($pass) < 8) api_error('Password must be at least 8 characters.');

    if (!$uname) $uname = strtolower(str_replace(' ', '.', $name)) . rand(10,99);
    $hash = password_hash($pass, PASSWORD_BCRYPT);

    $db->begin_transaction();
    $stmt = $db->prepare("INSERT INTO users (username,email,password_hash,role,full_name) VALUES (?,?,?,?,?)");
    $stmt->bind_param('sssss', $uname, $email, $hash, $role, $name);
    if (!$stmt->execute()) {
        if ($db->errno === 1062) api_error('That email or username is already registered.');
        api_error('Database error.');
    }
    $new_id = $db->insert_id;
    $stmt->close();

    if ($role === 'Teacher') save_teacher_assignments($db, (int)$new_id, $assignments);
    $db->commit();

    log_action($db, $uid, $ulabel, 'ACCOUNT_CREATED', "$name ($role)");
    json_out(['ok' => true, 'id' => $new_id], 201);
}

if ($m === 'PUT' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $b    = json_decode(file_get_contents('php://input'), true) ?? [];
    $name = trim($b['full_name'] ?? '');
    $email= trim($b['email']     ?? '');
    $pass = $b['password']        ?? '';
    $role = $b['role']           ?? '';
    $assignments = $b['assignments'] ?? null;
    if ($assignments !== null && !is_array($assignments)) api_error('Invalid teacher assignments.');
    if ($assignments === null && array_key_exists('section_ids', $b)) {
        if (!is_array($b['section_ids'])) api_error('Invalid section assignment.');
        $assignments = [];
        foreach ($b['section_ids'] as $section_id) {
            $section_id = (int)$section_id;
            $section = $db->prepare(
                "SELECT s.subject_name, sc.start_time, sc.late_after
                 FROM sections s LEFT JOIN attendance_schedules sc ON sc.section_id = s.id
                 WHERE s.id = ?"
            );
            $section->bind_param('i', $section_id);
            $section->execute();
            $values = $section->get_result()->fetch_assoc();
            $section->close();
            if ($values) $assignments[] = [
                'section_id' => $section_id,
                'subject_name' => $values['subject_name'] ?: 'General',
                'start_time' => $values['start_time'],
                'late_after' => $values['late_after'],
                'legacy' => true,
            ];
        }
    } elseif ($assignments === null && array_key_exists('section_id', $b)) {
        $assignments = [];
        if (!empty($b['section_id'])) {
            $section_id = (int)$b['section_id'];
            $section = $db->prepare(
                "SELECT s.subject_name, sc.start_time, sc.late_after
                 FROM sections s LEFT JOIN attendance_schedules sc ON sc.section_id = s.id
                 WHERE s.id = ?"
            );
            $section->bind_param('i', $section_id);
            $section->execute();
            $values = $section->get_result()->fetch_assoc();
            $section->close();
            if ($values) $assignments[] = [
                'section_id' => $section_id,
                'subject_name' => $values['subject_name'] ?: 'General',
                'start_time' => $values['start_time'],
                'late_after' => $values['late_after'],
                'legacy' => true,
            ];
        }
    }
    if ($assignments !== null) $assignments = normalize_teacher_assignments($db, $assignments, $id);

    $stmt = $db->prepare("SELECT full_name, email, role FROM users WHERE id=?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $old = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$old) api_error('User not found.', 404);

    if ($name || $email || $role || $pass) {
        $update_name = $name ?: $old['full_name'];
        if ($email && !filter_var($email, FILTER_VALIDATE_EMAIL)) api_error('Invalid email.');
        if ($pass && strlen($pass) < 6) api_error('Password must be at least 6 characters.');

        $fields = 'full_name = ?';
        $types  = 's';
        $params = [$update_name];
        if ($email) { $fields .= ', email = ?'; $types .= 's'; $params[] = $email; }
        if ($pass) {
            $hash = password_hash($pass, PASSWORD_BCRYPT);
            $fields .= ', password_hash = ?';
            $types .= 's';
            $params[] = $hash;
        }
        if ($role && in_array($role, ['Administrator','Teacher'])) { $fields .= ', role = ?'; $types .= 's'; $params[] = $role; }
        $types  .= 'i';
        $params[] = $id;

        $db->begin_transaction();
        $stmt2 = $db->prepare("UPDATE users SET $fields WHERE id = ?");
        $stmt2->bind_param($types, ...$params);
        if (!$stmt2->execute()) api_error('Database error.');
        $stmt2->close();
        if ($assignments !== null && $old['role'] === 'Teacher') save_teacher_assignments($db, $id, $assignments);
        $db->commit();
        log_action($db, $uid, $ulabel, 'ACCOUNT_UPDATED', "{$old['full_name']} → $update_name");
    } else if ($assignments !== null && $old['role'] === 'Teacher') {
        $db->begin_transaction();
        save_teacher_assignments($db, $id, $assignments);
        $db->commit();
        log_action($db, $uid, $ulabel, 'ASSIGNMENTS_UPDATED', "Teacher ID {$id} ({$old['full_name']})");
    }
    json_out(['ok' => true]);
}

if ($m === 'PATCH' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);
    $b = json_decode(file_get_contents('php://input'), true) ?? [];

    $stmt = $db->prepare("SELECT full_name, role, is_active FROM users WHERE id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $u2 = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$u2) api_error('User not found.', 404);

    if ($act === 'toggle_status') {
        if ($u2['role'] === 'Administrator' && $u2['is_active']) {
            api_error('Administrator accounts cannot be deactivated.', 403);
        }
        $new = $u2['is_active'] ? 0 : 1;
        $db->query("UPDATE users SET is_active=$new WHERE id=$id");
        $label = $new ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED';
        log_action($db, $uid, $ulabel, $label, $u2['full_name']);
        json_out(['ok' => true, 'is_active' => $new]);
    }

    if ($act === 'reset_password') {
        $new_pass = $b['password'] ?? '';
        if (strlen($new_pass) < 8) api_error('New password must be at least 8 characters.');
        $hash = password_hash($new_pass, PASSWORD_BCRYPT);
        $stmt = $db->prepare("UPDATE users SET password_hash=? WHERE id=?");
        $stmt->bind_param('si', $hash, $id);
        $stmt->execute();
        $stmt->close();
        log_action($db, $uid, $ulabel, 'PASSWORD_RESET', "Reset password for {$u2['full_name']}");
        json_out(['ok' => true]);
    }

    api_error('Unknown action.');
}

if ($m === 'DELETE' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);

    $stmt = $db->prepare("SELECT id, username, full_name, role FROM users WHERE id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $target = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$target) api_error('User not found.', 404);
    if ($target['role'] === 'Administrator') {
        api_error('Administrator accounts cannot be deleted.', 403);
    }

    $db->begin_transaction();
    try {
        // Clear assignment_id on attendance records to preserve attendance records without foreign key violation
        $db->query("UPDATE attendance SET assignment_id = NULL WHERE assignment_id IN (SELECT id FROM teacher_sections WHERE user_id = $id)");
        // Clear corrected_by on attendance records
        $db->query("UPDATE attendance SET corrected_by = NULL WHERE corrected_by = $id");
        // Clear activity_logs user_id
        $db->query("UPDATE activity_logs SET user_id = NULL WHERE user_id = $id");
        // Delete user sessions
        $db->query("DELETE FROM sessions WHERE user_id = $id");
        // Delete teacher assignments
        $db->query("DELETE FROM teacher_sections WHERE user_id = $id");
        // Delete the teacher account
        $db->query("DELETE FROM users WHERE id = $id AND role = 'Teacher'");
        $db->commit();
    } catch (Exception $ex) {
        $db->rollback();
        api_error('Failed to delete teacher account: ' . $ex->getMessage(), 500);
    }

    log_action($db, $uid, $ulabel, 'ACCOUNT_DELETED', "Teacher {$target['full_name']} (@{$target['username']})");
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
