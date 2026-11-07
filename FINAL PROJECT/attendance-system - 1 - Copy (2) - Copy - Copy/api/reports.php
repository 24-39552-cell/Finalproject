<?php
/**
 * reports.php — Generate attendance reports and export as Excel (CSV).
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$is_admin = $user['role'] === 'Administrator';
$uid  = (int)$user['id'];
$ulabel = $user['full_name'];
$m    = $_SERVER['REQUEST_METHOD'];

$today = date('Y-m-d');
$type     = $_GET['type']       ?? 'Daily';   // Daily|Weekly|Monthly|Student|Class
$date_ref = $_GET['date']       ?? $today;
$sec_f    = $_GET['section_id'] ?? '';
$assignment_f = (int)($_GET['assignment_id'] ?? 0);
$stu_f    = $_GET['student_id'] ?? '';
$export   = ($_GET['export']    ?? '') === 'excel';

// Compute date range
if (!empty($_GET['date_from']) && !empty($_GET['date_to'])) {
    $date_a = $_GET['date_from'];
    $date_b = $_GET['date_to'];
} elseif ($type === 'Daily') {
    $date_a = $date_b = $date_ref;
} elseif ($type === 'Weekly') {
    $d = new DateTime($date_ref);
    $d->modify('-6 days');
    $date_a = $d->format('Y-m-d');
    $date_b = $date_ref;
} elseif ($type === 'Monthly' || $type === 'Student' || $type === 'Class') {
    $date_a = substr($date_ref, 0, 8) . '01';
    $last   = (new DateTime($date_a))->format('t');
    $date_b = substr($date_ref, 0, 8) . $last;
} else {
    $date_a = $date_b = $date_ref;
}

// Build student pool
$where_stu = ['st.is_active = 1'];
$params_stu = [];
$types_stu  = '';
$teacher_assignment_ids = [];

if (!$is_admin) {
    $stmt = $db->prepare("SELECT id, section_id FROM teacher_sections WHERE user_id=? AND is_active=1");
    $stmt->bind_param('i', $uid);
    $stmt->execute();
    $result = $stmt->get_result();
    $teacher_sections = [];
    while ($r = $result->fetch_assoc()) {
        $teacher_assignment_ids[] = (int)$r['id'];
        $teacher_sections[] = (int)$r['section_id'];
    }
    $stmt->close();
    $teacher_sections = array_values(array_unique($teacher_sections));
    if (!$teacher_assignment_ids) json_out([]);
    $where_stu[] = 'st.section_id IN (' . implode(',', array_fill(0, count($teacher_sections), '?')) . ')';
    $types_stu  .= str_repeat('i', count($teacher_sections));
    $params_stu = array_merge($params_stu, $teacher_sections);
} elseif ($sec_f) {
    $where_stu[] = 'st.section_id = ?';
    $types_stu  .= 'i';
    $params_stu[] = (int)$sec_f;
}
if ($assignment_f) {
    if (!$is_admin && !in_array($assignment_f, $teacher_assignment_ids, true)) api_error('Access denied.', 403);
    $assignment_check = $db->prepare("SELECT section_id FROM teacher_sections WHERE id=? AND is_active=1");
    $assignment_check->bind_param('i', $assignment_f);
    $assignment_check->execute();
    $assignment_row = $assignment_check->get_result()->fetch_assoc();
    $assignment_check->close();
    if (!$assignment_row) api_error('Assignment not found.', 404);
    if (!$is_admin) {
        $where_stu[] = 'st.section_id = ?';
        $types_stu .= 'i';
        $params_stu[] = (int)$assignment_row['section_id'];
    }
}

if ($stu_f) {
    $where_stu[] = 'st.id = ?';
    $types_stu  .= 'i';
    $params_stu[] = (int)$stu_f;
}

$stu_sql = "SELECT st.id, st.student_id, st.full_name, s.name AS section_name FROM students st LEFT JOIN sections s ON s.id=st.section_id WHERE " . implode(' AND ', $where_stu) . " ORDER BY st.full_name";

if ($types_stu) {
    $stmt = $db->prepare($stu_sql);
    $stmt->bind_param($types_stu, ...$params_stu);
    $stmt->execute();
    $res = $stmt->get_result();
} else {
    $res = $db->query($stu_sql);
}
$students = [];
while ($r = $res->fetch_assoc()) $students[] = $r;

// Gather attendance counts in range in a single grouped query
$counts_map = [];
if (!empty($students)) {
    $s_ids = array_map(function ($s) { return (int)$s['id']; }, $students);
    $ph = implode(',', array_fill(0, count($s_ids), '?'));
    $types = str_repeat('i', count($s_ids)) . 'ss';
    $params = array_merge($s_ids, [$date_a, $date_b]);
    $attendance_where = "student_id IN ($ph) AND date BETWEEN ? AND ?";
    if ($assignment_f) {
        $attendance_where .= " AND assignment_id = ?";
        $types .= 'i';
        $params[] = $assignment_f;
    } elseif (!$is_admin) {
        $assignment_ph = implode(',', array_fill(0, count($teacher_assignment_ids), '?'));
        $attendance_where .= " AND assignment_id IN ($assignment_ph)";
        $types .= str_repeat('i', count($teacher_assignment_ids));
        $params = array_merge($params, $teacher_assignment_ids);
    }
    $stmt = $db->prepare("SELECT student_id, status, COUNT(*) AS cnt FROM attendance WHERE $attendance_where GROUP BY student_id, status");
    $stmt->bind_param($types, ...$params);
    $stmt->execute();
    $res2 = $stmt->get_result();
    while ($r = $res2->fetch_assoc()) {
        $counts_map[(int)$r['student_id']][$r['status']] = (int)$r['cnt'];
    }
    $stmt->close();
}

$rows = [];
foreach ($students as $stu) {
    $sid = (int)$stu['id'];
    $c = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0];
    if (isset($counts_map[$sid])) {
        foreach ($counts_map[$sid] as $st => $cnt) {
            $c[$st] = $cnt;
        }
    }
    $total = array_sum($c);
    $rate  = $total ? round((($c['Present'] + $c['Late']) / $total) * 100) . '%' : '—';
    $rows[] = [
        'student_id'   => $stu['student_id'],
        'full_name'    => $stu['full_name'],
        'section_name' => $stu['section_name'] ?: 'Unassigned',
        'present'      => $c['Present'],
        'late'         => $c['Late'],
        'absent'       => $c['Absent'],
        'excused'      => $c['Excused'],
        'rate'         => $rate,
    ];
}

if ($export) {
    // Disable json header and send CSV
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="attendance_report_' . date('Ymd') . '.csv"');
    $out = fopen('php://output', 'w');
    fprintf($out, chr(0xEF).chr(0xBB).chr(0xBF)); // UTF-8 BOM
    fputcsv($out, ['Attendance Report', ucfirst($type), "$date_a to $date_b"]);
    fputcsv($out, ['Student ID','Full Name','Section','Present','Late','Absent','Excused','Attendance Rate']);
    foreach ($rows as $row) {
        fputcsv($out, [$row['student_id'], $row['full_name'], $row['section_name'],
                       $row['present'], $row['late'], $row['absent'], $row['excused'], $row['rate']]);
    }
    fclose($out);
    log_action($db, $uid, $ulabel, 'REPORT_EXPORTED', "{$type} report {$date_a} to {$date_b}");
    exit;
}

log_action($db, $uid, $ulabel, 'REPORT_GENERATED', "{$type} report {$date_a} to {$date_b} (" . count($rows) . " students)");
json_out([
    'type'      => $type,
    'date_from' => $date_a,
    'date_to'   => $date_b,
    'rows'      => $rows,
]);
