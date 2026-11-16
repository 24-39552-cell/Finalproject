<?php
/**
 * students.php — CRUD for students.
 * GET    list, GET ?id=N single
 * POST   create
 * PUT    ?id=N update
 * PATCH  ?id=N&action=toggle_status | register_face | register_fingerprint | update_bio
 * DELETE ?id=N  (admin only, sets inactive)
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$m    = $_SERVER['REQUEST_METHOD'];
$id   = isset($_GET['id']) ? (int)$_GET['id'] : 0;
$act  = $_GET['action'] ?? '';

$is_admin   = $user['role'] === 'Administrator';
$uid        = (int)$user['id'];
$ulabel     = $user['full_name'];

// Teacher: resolve all active sections assigned to this teacher.
function teacher_section_ids(mysqli $db, int $uid): array {
    $stmt = $db->prepare("SELECT DISTINCT section_id FROM teacher_sections WHERE user_id = ? AND is_active = 1");
    $stmt->bind_param('i', $uid);
    $stmt->execute();
    $result = $stmt->get_result();
    $sections = [];
    while ($row = $result->fetch_assoc()) $sections[] = (int)$row['section_id'];
    $stmt->close();
    return $sections;
}

function build_where(mysqli $db, array $user, array $f): array {
    $where = ['1=1'];
    $params = [];
    $types = '';

    if ($user['role'] === 'Teacher') {
        $sections = teacher_section_ids($db, (int)$user['id']);
        if (!$sections) { return [['1=0'], [], '']; }
        $where[] = 'st.section_id IN (' . implode(',', array_fill(0, count($sections), '?')) . ')';
        $types  .= str_repeat('i', count($sections));
        $params = array_merge($params, $sections);
    } elseif (!empty($f['section_id'])) {
        $where[] = 'st.section_id = ?';
        $types  .= 'i';
        $params[] = (int)$f['section_id'];
    }

    if (!empty($f['grade_level'])) {
        $where[] = 's.grade_level = ?';
        $types  .= 's';
        $params[] = $f['grade_level'];
    }

    if (!empty($f['school_year'])) {
        $where[] = 'st.school_year = ?';
        $types  .= 's';
        $params[] = $f['school_year'];
    }

    if (!empty($f['status'])) {
        $active = $f['status'] === 'Active' ? 1 : 0;
        $where[] = 'st.is_active = ?';
        $types  .= 'i';
        $params[] = $active;
    }

    if (!empty($f['gender'])) {
        $where[] = 'st.gender = ?';
        $types  .= 's';
        $params[] = $f['gender'];
    }

    if (!empty($f['q'])) {
        $q = '%' . $f['q'] . '%';
        $where[] = '(st.full_name LIKE ? OR st.student_id LIKE ?)';
        $types  .= 'ss';
        $params[] = $q;
        $params[] = $q;
    }

    return [$where, $params, $types];
}

if ($m === 'GET' && !$id) {
    $f = [
        'section_id'  => $_GET['section_id'] ?? '',
        'grade_level' => $_GET['grade_level'] ?? '',
        'school_year' => $_GET['school_year'] ?? '',
        'status'      => $_GET['status'] ?? '',
        'gender'      => $_GET['gender'] ?? '',
        'q'           => $_GET['q'] ?? '',
    ];
    [$where, $params, $types] = build_where($db, $user, $f);
    $sql = "SELECT st.*, s.name AS section_name, s.grade_level FROM students st LEFT JOIN sections s ON s.id = st.section_id WHERE " . implode(' AND ', $where) . " ORDER BY st.full_name";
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
    $stmt = $db->prepare("SELECT st.*, s.name AS section_name, s.grade_level FROM students st LEFT JOIN sections s ON s.id = st.section_id WHERE st.id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row) api_error('Student not found.', 404);
    if (!$is_admin) {
        $sections = teacher_section_ids($db, $uid);
        if (!in_array((int)$row['section_id'], $sections, true)) api_error('Access denied.', 403);
    }
    json_out($row);
}

if ($m === 'POST') {
    // Both Admin and authorized Teacher can register students (FR-06, FR-40)
    $b = json_decode(file_get_contents('php://input'), true) ?? [];
    $sid  = trim($b['student_id'] ?? '');
    $name = trim($b['full_name']  ?? '');
    $sy   = trim($b['school_year'] ?? '');

    if (!$sid)  api_error('Student ID is required.');
    if (!$name) api_error('Full name is required.');
    $gender = trim($b['gender'] ?? '');
    if (!$gender) api_error('Gender is required.');

    if (!$is_admin) {
        $sections = teacher_section_ids($db, $uid);
        if (!$sections) api_error('You must be assigned to a section before adding students.', 403);
        $sec = !empty($b['section_id']) ? (int)$b['section_id'] : $sections[0];
        if (!in_array($sec, $sections, true)) api_error('You may only add students to your assigned sections.', 403);
    } else {
        $sec = !empty($b['section_id']) ? (int)$b['section_id'] : null;
    }

    $stmt = $db->prepare("INSERT INTO students (student_id, full_name, gender, section_id, school_year) VALUES (?,?,?,?,?)");
    $stmt->bind_param('sssis', $sid, $name, $gender, $sec, $sy);
    if (!$stmt->execute()) {
        if ($db->errno === 1062) api_error('That Student ID is already registered.');
        api_error('Database error: ' . $db->error);
    }
    $new_id = $db->insert_id;
    $stmt->close();

    $sec_label = 'Unassigned';
    if ($sec) {
        $sres = $db->query("SELECT name FROM sections WHERE id=$sec LIMIT 1");
        if ($srow = $sres->fetch_assoc()) $sec_label = $srow['name'];
    }

    log_action($db, $uid, $ulabel, 'STUDENT_CREATED', "$name ($sid) - Section: $sec_label");
    $stmt2 = $db->prepare("SELECT st.*, s.name AS section_name, s.grade_level FROM students st LEFT JOIN sections s ON s.id = st.section_id WHERE st.id = ?");
    $stmt2->bind_param('i', $new_id);
    $stmt2->execute();
    json_out($stmt2->get_result()->fetch_assoc(), 201);
}

if ($m === 'PUT' && $id) {
    // Both Admin and authorized Teacher can update permitted student info (FR-08, FR-40)
    $b    = json_decode(file_get_contents('php://input'), true) ?? [];
    $name = trim($b['full_name']  ?? '');
    $sy   = trim($b['school_year'] ?? '');
    $sid  = trim($b['student_id'] ?? '');

    if (!$name) api_error('Full name is required.');

    $stmt = $db->prepare("SELECT st.*, s.name AS section_name FROM students st LEFT JOIN sections s ON s.id = st.section_id WHERE st.id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $old = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$old) api_error('Student not found.', 404);

    if (!$is_admin) {
        $teacher_sections = teacher_section_ids($db, $uid);
        if (!in_array((int)$old['section_id'], $teacher_sections, true)) api_error('Access denied.', 403);
        $sec = (int)$old['section_id']; // Teachers cannot change student section assignment
    } else {
        $sec = array_key_exists('section_id', $b)
            ? (!empty($b['section_id']) ? (int)$b['section_id'] : null)
            : $old['section_id'];
    }

    $final_sid = $sid ?: $old['student_id'];
    $gender = trim($b['gender'] ?? ($old['gender'] ?? ''));
    $stmt2 = $db->prepare("UPDATE students SET full_name=?, gender=?, section_id=?, school_year=?, student_id=? WHERE id=?");
    $stmt2->bind_param('sssisi', $name, $gender, $sec, $sy, $final_sid, $id);
    if (!$stmt2->execute()) {
        if ($db->errno === 1062) api_error('That Student ID is already used.');
        api_error('Database error.');
    }
    $stmt2->close();
    log_action($db, $uid, $ulabel, 'STUDENT_UPDATED', "{$old['full_name']} ({$old['student_id']}) → $name");
    json_out(['ok' => true]);
}

if ($m === 'PATCH' && $id) {
    $b = json_decode(file_get_contents('php://input'), true) ?? [];

    $stmt = $db->prepare("SELECT st.*, s.name AS section_name FROM students st LEFT JOIN sections s ON s.id = st.section_id WHERE st.id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $stu = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$stu) api_error('Student not found.', 404);

    if (!$is_admin) {
        $sections = teacher_section_ids($db, $uid);
        if (!in_array((int)$stu['section_id'], $sections, true)) api_error('Access denied.', 403);
    }

    $sec_desc = $stu['section_name'] ?: 'Unassigned';

    if ($act === 'toggle_status') {
        if (!$is_admin) api_error('Access denied.', 403);
        $new = $stu['is_active'] ? 0 : 1;
        $db->query("UPDATE students SET is_active=$new WHERE id=$id");
        $label = $new ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED';
        log_action($db, $uid, $ulabel, $label, "{$stu['full_name']} ({$stu['student_id']})");
        json_out(['ok' => true, 'is_active' => $new]);
    }

    if ($act === 'register_face') {
        $db->query("UPDATE students SET face_registered=1 WHERE id=$id");
        $action_label = $stu['face_registered'] ? 'UPDATE_FACIAL' : 'REGISTER_FACIAL';
        log_action($db, $uid, $ulabel, $action_label, "Student: {$stu['full_name']} ({$stu['student_id']}), Section: $sec_desc");
        json_out(['ok' => true]);
    }

    if ($act === 'register_fingerprint') {
        $tpl = trim($b['template_id'] ?? '');

        // FR-19 Duplicate Fingerprint Prevention
        if ($tpl) {
            $stmt_chk = $db->prepare("SELECT id, student_id, full_name FROM students WHERE fingerprint_template_id = ? AND id != ? LIMIT 1");
            $stmt_chk->bind_param('si', $tpl, $id);
            $stmt_chk->execute();
            $dup = $stmt_chk->get_result()->fetch_assoc();
            $stmt_chk->close();
            if ($dup) {
                log_action($db, $uid, $ulabel, 'FAILED_BIOMETRIC_REGISTRATION', "Duplicate fingerprint '$tpl' detected for {$stu['full_name']}: already assigned to {$dup['full_name']} ({$dup['student_id']})", 'Failed');
                api_error("Duplicate fingerprint detected: this fingerprint is already registered to {$dup['full_name']} ({$dup['student_id']}).", 409);
            }
        }

        $stmt_up = $db->prepare("UPDATE students SET fingerprint_registered=1, fingerprint_template_id=? WHERE id=?");
        $stmt_up->bind_param('si', $tpl, $id);
        $stmt_up->execute();
        $stmt_up->close();

        $action_label = $stu['fingerprint_registered'] ? 'UPDATE_FINGERPRINT' : 'REGISTER_FINGERPRINT';
        log_action($db, $uid, $ulabel, $action_label, "Student: {$stu['full_name']} ({$stu['student_id']}), Section: $sec_desc" . ($tpl ? ", Template: $tpl" : ''));
        json_out(['ok' => true]);
    }

    if ($act === 'log_failed_biometric') {
        $bio_type = trim($b['type'] ?? 'Biometric');
        $reason   = trim($b['reason'] ?? 'Capture failed or cancelled');
        log_action($db, $uid, $ulabel, 'FAILED_BIOMETRIC_REGISTRATION', "$bio_type registration failed for {$stu['full_name']} ({$stu['student_id']}) in $sec_desc: $reason", 'Failed');
        json_out(['ok' => true]);
    }

    api_error('Unknown action.');
}

if ($m === 'DELETE' && $id) {
    if (!$is_admin) api_error('Access denied.', 403);

    $stmt = $db->prepare("SELECT id, student_id, full_name, is_active FROM students WHERE id = ?");
    $stmt->bind_param('i', $id);
    $stmt->execute();
    $target = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$target) api_error('Student not found.', 404);

    $db->begin_transaction();
    try {
        $db->query("DELETE FROM students WHERE id = $id");
        $db->commit();
    } catch (Exception $ex) {
        $db->rollback();
        $db->query("UPDATE students SET is_active = 0 WHERE id = $id");
    }

    log_action($db, $uid, $ulabel, 'STUDENT_DELETED', "{$target['full_name']} ({$target['student_id']})");
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
