<?php
/**
 * attendance.php — Record, list, correct attendance.
 * GET    list with filters
 * POST   create new record (device / manual)
 * PATCH  ?id=N  correct status
 * IoT endpoint: POST ?action=device_scan (device_key auth)
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db  = get_db();
$m   = $_SERVER['REQUEST_METHOD'];
$id  = isset($_GET['id']) ? (int)$_GET['id'] : 0;
$act = $_GET['action'] ?? '';

// --- IoT device scan (no cookie session, uses device_key) ---
if ($m === 'POST' && $act === 'device_scan') {
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $dkey  = $b['device_key']  ?? '';
    $s_ext = $b['student_id']  ?? ''; // student_id field (the external string ID)
    $method= $b['method']      ?? 'Facial Recognition';
    $ts    = $b['timestamp']   ?? date('Y-m-d H:i:s');

    if (!in_array($method, ['Facial Recognition','Fingerprint'])) $method = 'Facial Recognition';

    // Auth device
    $stmt = $db->prepare("SELECT id, device_code FROM devices WHERE device_key = ? LIMIT 1");
    $stmt->bind_param('s', $dkey);
    $stmt->execute();
    $dev = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$dev) api_error('Device not authorized.', 403);

    // Update device heartbeat
    $did = $dev['id'];
    $db->query("UPDATE devices SET status='Online', last_seen=NOW() WHERE id=$did");

    // Resolve student
    $stmt2 = $db->prepare("SELECT id, student_id, full_name, section_id, is_active FROM students WHERE student_id = ? LIMIT 1");
    $stmt2->bind_param('s', $s_ext);
    $stmt2->execute();
    $stu = $stmt2->get_result()->fetch_assoc();
    $stmt2->close();
    if (!$stu) api_error('Student not found.', 404);
    if (!$stu['is_active']) api_error('Student is inactive.', 422);

    $date_str = substr($ts, 0, 10);
    $time_str = substr($ts, 11, 8) ?: date('H:i:s');

    $assignment_id = isset($b['assignment_id']) ? (int)$b['assignment_id'] : 0;
    $assignments = $db->prepare(
        "SELECT id, subject_name, start_time, late_after FROM teacher_sections
         WHERE section_id = ? AND is_active = 1 ORDER BY id"
    );
    $assignments->bind_param('i', $stu['section_id']);
    $assignments->execute();
    $assignment_result = $assignments->get_result();
    $section_assignments = [];
    while ($assignment = $assignment_result->fetch_assoc()) $section_assignments[] = $assignment;
    $assignments->close();

    $assignment = null;
    if ($assignment_id) {
        foreach ($section_assignments as $candidate) {
            if ((int)$candidate['id'] === $assignment_id) $assignment = $candidate;
        }
        if (!$assignment) api_error('Assignment does not belong to this student’s section.', 422);
    } elseif (count($section_assignments) === 1) {
        $assignment = $section_assignments[0];
        $assignment_id = (int)$assignment['id'];
    } elseif (count($section_assignments) > 1) {
        api_error('This section has multiple subject assignments. Send assignment_id with the device scan.', 409);
    }

    if ($assignment) {
        if (!$assignment['late_after']) api_error('Attendance schedule is not configured for this teacher assignment.', 409);
        $schedule = ['late_after' => $assignment['late_after']];
    } else {
        $schedule = get_schedule($db, $stu['section_id']);
        if (!$schedule) api_error('Attendance schedule is not configured for this section.', 409);
    }
    $assignment_id = $assignment ? (int)$assignment['id'] : null;

    // Duplicate check is scoped to the subject assignment.
    $stmt3 = $assignment_id
        ? $db->prepare("SELECT id FROM attendance WHERE student_id = ? AND date = ? AND assignment_id = ?")
        : $db->prepare("SELECT id FROM attendance WHERE student_id = ? AND date = ? AND assignment_id IS NULL");
    if ($assignment_id) $stmt3->bind_param('isi', $stu['id'], $date_str, $assignment_id);
    else $stmt3->bind_param('is', $stu['id'], $date_str);
    $stmt3->execute();
    if ($stmt3->get_result()->fetch_assoc()) {
        $stmt3->close();
        json_out([
            'error'            => "Attendance already recorded for {$stu['full_name']} today.",
            'already_recorded' => true,
            'student_name'     => $stu['full_name']
        ], 409);
    }
    $stmt3->close();

    // Determine Present/Late/Absent following configured schedule
    $status = 'Present';
    if (!empty($schedule['end_time']) && $time_str > $schedule['end_time']) {
        $status = 'Absent';
    } elseif ($time_str > $schedule['late_after']) {
        $status = 'Late';
    } else {
        $status = 'Present';
    }

    $stmt4 = $db->prepare("INSERT INTO attendance (student_id,assignment_id,date,time_in,status,method,device_id) VALUES (?,?,?,?,?,?,?)");
    $stmt4->bind_param('iissssi', $stu['id'], $assignment_id, $date_str, $time_str, $status, $method, $did);
    $stmt4->execute();
    $att_id = $db->insert_id;
    $stmt4->close();

    log_action($db, null, "Device:{$dev['device_code']}", 'ATTENDANCE_RECORDED', "{$stu['full_name']} via $method — $status");
    $time_formatted = date('g:i A', strtotime($time_str));
    json_out([
        'ok'             => true,
        'attendance_id'  => $att_id,
        'assignment_id' => $assignment_id,
        'subject_name'  => $assignment['subject_name'] ?? null,
        'student_name'   => $stu['full_name'],
        'student_id'     => $stu['student_id'],
        'date'           => $date_str,
        'time'           => $time_str,
        'time_formatted' => $time_formatted,
        'status'         => $status,
        'method'         => $method,
        'message'        => 'Attendance Recorded'
    ], 201);
}

// --- Device heartbeat ---
if ($m === 'POST' && $act === 'heartbeat') {
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $dkey = $b['device_key'] ?? '';
    if (!$dkey) api_error('device_key required.');
    $stmt = $db->prepare("UPDATE devices SET status='Online', last_seen=NOW() WHERE device_key=?");
    $stmt->bind_param('s', $dkey);
    $stmt->execute();
    $stmt->close();
    json_out(['ok' => true]);
}

// --- Web authenticated endpoints ---
$user   = require_auth($db);
$is_admin = $user['role'] === 'Administrator';
$uid    = (int)$user['id'];
$ulabel = $user['full_name'];

function teacher_section_students(mysqli $db, int $uid): array {
    $stmt = $db->prepare("SELECT DISTINCT st.id FROM students st JOIN teacher_sections ts ON ts.section_id = st.section_id WHERE ts.user_id = ? AND ts.is_active = 1");
    $stmt->bind_param('i', $uid);
    $stmt->execute();
    $res = $stmt->get_result();
    $ids = [];
    while ($r = $res->fetch_assoc()) $ids[] = (int)$r['id'];
    $stmt->close();
    return $ids;
}

if ($m === 'GET') {
    if (($_GET['assignments'] ?? '') === '1') {
        $sql = "SELECT ts.id, ts.user_id, ts.section_id, ts.subject_name, ts.start_time, ts.late_after,
                       s.name AS section_name, u.full_name AS teacher_name
                FROM teacher_sections ts
                JOIN sections s ON s.id = ts.section_id
                JOIN users u ON u.id = ts.user_id
                WHERE ts.is_active = 1";
        if (!$is_admin) $sql .= " AND ts.user_id = " . $uid;
        $sql .= " ORDER BY s.name, ts.subject_name, u.full_name";
        $res = $db->query($sql);
        $assignments = [];
        while ($row = $res->fetch_assoc()) $assignments[] = $row;
        json_out($assignments);
    }

    $date_f    = $_GET['date']       ?? '';
    $date_from = $_GET['date_from']  ?? '';
    $date_to   = $_GET['date_to']    ?? '';
    $sec_f     = $_GET['section_id'] ?? '';
    $grade_f   = $_GET['grade_level']?? '';
    $stu_f     = $_GET['student_id'] ?? '';
    $status_f  = $_GET['status']     ?? '';
    $method_f  = $_GET['method']     ?? '';
    $q         = $_GET['q']          ?? '';
    $limit     = min((int)($_GET['limit'] ?? 200), 500);
    $offset    = (int)($_GET['offset'] ?? 0);

    $where = ['1=1'];
    $params= [];
    $types = '';

    if (!$is_admin) {
        $where[] = "(a.assignment_id IN (SELECT id FROM teacher_sections WHERE user_id = ? AND is_active = 1)
                     OR (a.assignment_id IS NULL AND st.section_id IN (SELECT section_id FROM teacher_sections WHERE user_id = ? AND is_active = 1)))";
        $types .= 'ii';
        $params[] = $uid;
        $params[] = $uid;
    }
    if ($sec_f) {
        $where[] = 'st.section_id = ?';
        $types  .= 'i';
        $params[] = (int)$sec_f;
    }
    if (!empty($_GET['assignment_id'])) {
        $where[] = 'a.assignment_id = ?';
        $types .= 'i';
        $params[] = (int)$_GET['assignment_id'];
    }

    if ($grade_f) {
        $where[] = 's.grade_level = ?';
        $types  .= 's';
        $params[] = $grade_f;
    }

    if ($stu_f) {
        $where[] = 'a.student_id = ?';
        $types  .= 'i';
        $params[] = (int)$stu_f;
    }

    if ($date_from && $date_to) {
        $where[] = 'a.date BETWEEN ? AND ?';
        $types  .= 'ss';
        $params[] = $date_from;
        $params[] = $date_to;
    } elseif ($date_f) {
        $where[] = 'a.date = ?';
        $types  .= 's';
        $params[] = $date_f;
    }

    if ($status_f) { $where[] = 'a.status = ?'; $types .= 's'; $params[] = $status_f; }
    if ($method_f) { $where[] = 'a.method = ?'; $types .= 's'; $params[] = $method_f; }
    if ($q) {
        $qlike = "%$q%";
        $where[] = '(st.full_name LIKE ? OR st.student_id LIKE ?)';
        $types  .= 'ss';
        $params[] = $qlike; $params[] = $qlike;
    }

    $sql = "SELECT a.id, a.date, a.time_in, a.status, a.method, a.created_at,
                   st.id AS student_db_id, st.student_id AS student_ext_id, st.full_name AS student_name,
                   st.section_id, s.name AS section_name, s.grade_level, d.device_code,
                   u2.full_name AS corrected_by_name, a.corrected_at,
                   a.assignment_id, ts.subject_name
            FROM attendance a
            JOIN students st ON st.id = a.student_id
            LEFT JOIN sections s ON s.id = st.section_id
            LEFT JOIN devices d ON d.id = a.device_id
            LEFT JOIN users u2 ON u2.id = a.corrected_by
            LEFT JOIN teacher_sections ts ON ts.id = a.assignment_id
            WHERE " . implode(' AND ', $where) . "
            ORDER BY a.date DESC, a.time_in DESC
            LIMIT $limit OFFSET $offset";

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

if ($m === 'POST') {
    // Manual attendance entry by web user
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $stu_id  = (int)($b['student_id'] ?? 0);
    $assignment_id = (int)($b['assignment_id'] ?? 0);
    $selected_subject = trim((string)($b['subject_name'] ?? ''));
    $selected_section_id = (int)($b['section_id'] ?? 0);
    $date    = $b['date']   ?? date('Y-m-d');
    $time_in = $b['time_in'] ?? null;
    $status  = $b['status'] ?? 'Absent';
    $method  = 'Manual';

    if (!$stu_id) api_error('student_id required.');
    if (!$assignment_id) api_error('assignment_id required.');
    if ($selected_subject === '' || !$selected_section_id) {
        api_error('Select a valid assigned subject and section.');
    }
    if (!in_array($status, ['Present','Late','Absent','Excused'])) api_error('Invalid status.');

    // Resolve the submitted assignment against the database, not the browser session.
    $assignment_stmt = $db->prepare(
        "SELECT ts.section_id, ts.subject_name, ts.start_time, ts.late_after
         FROM teacher_sections ts
         WHERE ts.id = ? AND ts.is_active = 1
           AND ts.section_id = ? AND ts.subject_name = ?" .
           (!$is_admin ? " AND ts.user_id = ?" : "")
    );
    if ($is_admin) {
        $assignment_stmt->bind_param('iis', $assignment_id, $selected_section_id, $selected_subject);
    } else {
        $assignment_stmt->bind_param('iisi', $assignment_id, $selected_section_id, $selected_subject, $uid);
    }
    $assignment_stmt->execute();
    $assignment_row = $assignment_stmt->get_result()->fetch_assoc();
    $assignment_stmt->close();
    if (!$assignment_row) api_error('That subject is not assigned to your account for the selected section. Choose an assignment approved by the Administrator.', 403);
    if (!$assignment_row['start_time'] || !$assignment_row['late_after']
        || $assignment_row['late_after'] <= $assignment_row['start_time']) {
        api_error('The selected assignment does not have a valid attendance schedule. Contact the Administrator.', 409);
    }

    $student_stmt = $db->prepare("SELECT section_id FROM students WHERE id = ?");
    $student_stmt->bind_param('i', $stu_id);
    $student_stmt->execute();
    $student_row = $student_stmt->get_result()->fetch_assoc();
    $student_stmt->close();
    if (!$student_row || (int)$student_row['section_id'] !== (int)$assignment_row['section_id']) {
        api_error('The selected student does not belong to this assignment section.', 422);
    }

    if (!$is_admin) {
        if (!in_array($status, ['Absent','Excused'])) api_error('Teachers may only manually set Absent or Excused.', 403);
    }

    // Duplicate check
    $stmt = $db->prepare("SELECT id FROM attendance WHERE student_id=? AND date=? AND assignment_id=?");
    $stmt->bind_param('isi', $stu_id, $date, $assignment_id);
    $stmt->execute();
    if ($stmt->get_result()->fetch_assoc()) {
        $stmt->close();
        api_error('Attendance record already exists for this student on this date.', 409);
    }
    $stmt->close();

    $stmt2 = $db->prepare("INSERT INTO attendance (student_id,assignment_id,date,time_in,status,method) VALUES (?,?,?,?,?,?)");
    $stmt2->bind_param('iissss', $stu_id, $assignment_id, $date, $time_in, $status, $method);
    $stmt2->execute();
    $att_id = $db->insert_id;
    $stmt2->close();

    $stmt3 = $db->prepare("SELECT full_name FROM students WHERE id=?");
    $stmt3->bind_param('i', $stu_id);
    $stmt3->execute();
    $sn = $stmt3->get_result()->fetch_assoc()['full_name'] ?? "Student $stu_id";
    $stmt3->close();

    log_action($db, $uid, $ulabel, 'ATTENDANCE_MARKED', "$sn on $date: $status (Manual)");
    json_out(['ok' => true, 'id' => $att_id], 201);
}

if ($m === 'PATCH' && $id) {
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $new_status = $b['status'] ?? '';
    if (!in_array($new_status, ['Present','Late','Absent','Excused'])) api_error('Invalid status.');

    $stmt = $db->prepare("SELECT a.*, st.full_name, st.section_id FROM attendance a JOIN students st ON st.id=a.student_id WHERE a.id=?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $att = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$att) api_error('Attendance record not found.', 404);

    if (!$is_admin) {
        $authorized = false;
        if (!empty($att['assignment_id'])) {
            $assignment_check = $db->prepare(
                "SELECT id FROM teacher_sections WHERE id = ? AND user_id = ? AND is_active = 1"
            );
            $assignment_check->bind_param('ii', $att['assignment_id'], $uid);
            $assignment_check->execute();
            $authorized = (bool)$assignment_check->get_result()->fetch_assoc();
            $assignment_check->close();
        } else {
            $ids = teacher_section_students($db, $uid);
            $authorized = in_array((int)$att['student_id'], $ids, true);
        }
        if (!$authorized) api_error('Access denied.', 403);
        if (!in_array($new_status, ['Absent','Excused'])) api_error('Teachers may only change to Absent or Excused.', 403);
    }

    $old = $att['status'];
    $now = date('Y-m-d H:i:s');
    $stmt2 = $db->prepare("UPDATE attendance SET status=?, corrected_by=?, corrected_at=? WHERE id=?");
    $stmt2->bind_param('sisi', $new_status, $uid, $now, $id);
    $stmt2->execute();
    $stmt2->close();

    log_action($db, $uid, $ulabel, 'ATTENDANCE_CORRECTED', "{$att['full_name']} on {$att['date']}: $old → $new_status");
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
