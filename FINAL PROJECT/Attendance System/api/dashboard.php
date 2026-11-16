<?php
/**
 * dashboard.php — Real stats for dashboard cards and charts.
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db   = get_db();
$user = require_auth($db);
$is_admin = $user['role'] === 'Administrator';
$uid  = (int)$user['id'];

$today = date('Y-m-d');

// Teacher: limit to assigned section
$sec_id = null;
$student_ids = [];
$section_ids = [];
$assignment_ids = [];
$assignments = [];
$student_id_ph = '';
$student_id_types = '';

if (!$is_admin) {
    $stmt = $db->prepare(
        "SELECT ts.id, ts.section_id, ts.subject_name,
                COALESCE(ts.day, sch.day, 'Monday - Friday') AS day,
                COALESCE(ts.start_time, sch.start_time) AS start_time,
                COALESCE(ts.late_after, sch.late_after) AS late_after,
                COALESCE(ts.end_time, sch.end_time) AS end_time,
                s.name AS section_name
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         LEFT JOIN attendance_schedules sch ON sch.section_id = ts.section_id
         WHERE ts.user_id = ? AND ts.is_active = 1 ORDER BY s.name, ts.subject_name"
    );
    $stmt->bind_param('i', $uid);
    $stmt->execute();
    $res = $stmt->get_result();
    while ($row = $res->fetch_assoc()) {
        $row['active_student_count'] = 0;
        $assignments[] = $row;
        $assignment_ids[] = (int)$row['id'];
        $section_ids[] = (int)$row['section_id'];
    }
    $stmt->close();
    $section_ids = array_values(array_unique($section_ids));
    $sec_id = $section_ids[0] ?? null;

    if ($section_ids) {
        $sec_ph = implode(',', array_fill(0, count($section_ids), '?'));
        $stmt = $db->prepare("SELECT DISTINCT id FROM students WHERE section_id IN ($sec_ph) AND is_active=1");
        $sec_types = str_repeat('i', count($section_ids));
        $stmt->bind_param($sec_types, ...$section_ids);
        $stmt->execute();
        $res = $stmt->get_result();
        while ($rr = $res->fetch_assoc()) $student_ids[] = (int)$rr['id'];
        $stmt->close();
    }
    if ($assignment_ids) {
        $assignment_ph = implode(',', array_fill(0, count($assignment_ids), '?'));
        $assignment_types = str_repeat('i', count($assignment_ids));
        $stmt = $db->prepare(
            "SELECT ts.id, COUNT(st.id) AS active_student_count
             FROM teacher_sections ts
             LEFT JOIN students st ON st.section_id = ts.section_id AND st.is_active = 1
             WHERE ts.id IN ($assignment_ph)
             GROUP BY ts.id"
        );
        $stmt->bind_param($assignment_types, ...$assignment_ids);
        $stmt->execute();
        $res = $stmt->get_result();
        $counts_by_assignment = [];
        while ($row = $res->fetch_assoc()) $counts_by_assignment[(int)$row['id']] = (int)$row['active_student_count'];
        $stmt->close();
        foreach ($assignments as &$assignment) {
            $assignment['active_student_count'] = $counts_by_assignment[(int)$assignment['id']] ?? 0;
        }
        unset($assignment);
    }
    if (empty($student_ids)) {
        json_out([
            'total_students' => 0, 'total_teachers' => 0,
            'unique_students' => 0,
            'present_today' => 0, 'late_today' => 0, 'absent_today' => 0, 'excused_today' => 0,
            'not_scanned_today' => 0,
            'face_registered' => 0, 'fp_registered' => 0,
            'recent_attendance' => [], 'recent_logs' => [],
            'attendance_chart' => [], 'devices' => [],
            'schedule' => null,
            'assignments' => $assignments,
        ]);
    }
    $student_id_ph    = implode(',', array_fill(0, count($student_ids), '?'));
    $student_id_types = str_repeat('i', count($student_ids));
}

// Total students (active)
if ($is_admin) {
    $total_stu = (int)$db->query("SELECT COUNT(*) AS c FROM students WHERE is_active=1")->fetch_assoc()['c'];
} else {
    // Count each assigned student only once across all subjects and sections
    $total_stu = count($student_ids);
}

// Total teachers (admin only)
$total_tea = $is_admin
    ? (int)$db->query("SELECT COUNT(*) AS c FROM users WHERE role='Teacher' AND is_active=1")->fetch_assoc()['c']
    : 0;

// Today's attendance counts
$counts = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0];
if ($is_admin) {
    $res = $db->query("SELECT status, COUNT(*) AS c FROM attendance WHERE date='$today' GROUP BY status");
    while ($r = $res->fetch_assoc()) {
        if (isset($counts[$r['status']])) $counts[$r['status']] = (int)$r['c'];
    }
} elseif (!empty($assignment_ids)) {
    $assignment_ph = implode(',', array_fill(0, count($assignment_ids), '?'));
    $assignment_types = str_repeat('i', count($assignment_ids));
    $stmt = $db->prepare("SELECT status, COUNT(*) AS c FROM attendance WHERE date=? AND assignment_id IN ($assignment_ph) GROUP BY status");
    $tmp = array_merge([$today], $assignment_ids);
    $stmt->bind_param('s' . $assignment_types, ...$tmp);
    $stmt->execute();
    $res = $stmt->get_result();
    while ($r = $res->fetch_assoc()) {
        if (isset($counts[$r['status']])) $counts[$r['status']] = (int)$r['c'];
    }
    $stmt->close();
}

$present = $counts['Present'];
$late    = $counts['Late'];
$absent  = $counts['Absent'];
$excused = $counts['Excused'];

$not_scanned = max(0, $total_stu - $present - $late - $absent - $excused);

// Biometric stats
if ($is_admin) {
    $bio = $db->query("SELECT SUM(face_registered) AS face, SUM(fingerprint_registered) AS fp FROM students WHERE is_active=1")->fetch_assoc();
} else {
    if (empty($student_ids)) {
        $bio = ['face'=>0,'fp'=>0];
    } else {
        $stmt = $db->prepare("SELECT SUM(face_registered) AS face, SUM(fingerprint_registered) AS fp FROM students WHERE id IN ($student_id_ph)");
        $stmt->bind_param($student_id_types, ...$student_ids);
        $stmt->execute();
        $bio = $stmt->get_result()->fetch_assoc();
        $stmt->close();
    }
}

// Recent attendance (today, biometric only)
$recent_sql = "SELECT a.time_in, a.status, a.method, d.device_code, st.full_name AS student_name, ts.subject_name
               FROM attendance a
               JOIN students st ON st.id=a.student_id
               LEFT JOIN devices d ON d.id=a.device_id
               LEFT JOIN teacher_sections ts ON ts.id=a.assignment_id
               WHERE a.date='" . $today . "' AND a.method != 'Manual'";
if (!$is_admin && !empty($assignment_ids)) {
    $assignment_ph = implode(',', array_fill(0, count($assignment_ids), '?'));
    $recent_sql .= " AND a.assignment_id IN ($assignment_ph)";
}
$recent_sql .= " ORDER BY a.time_in DESC LIMIT 10";

if (!$is_admin && !empty($assignment_ids)) {
    $stmt = $db->prepare($recent_sql);
    $assignment_types = str_repeat('i', count($assignment_ids));
    $stmt->bind_param($assignment_types, ...$assignment_ids);
    $stmt->execute();
    $res = $stmt->get_result();
} else {
    $res = $db->query($recent_sql);
}
$recent_att = [];
while ($r = $res->fetch_assoc()) $recent_att[] = $r;

// Attendance chart - last 7 school days
$chart_data = [];
$day_offset = 0;
$days_collected = 0;
while ($days_collected < 7 && $day_offset < 30) {
    $d = date('Y-m-d', strtotime("-$day_offset days"));
    $dow = (int)date('N', strtotime($d)); // 1=Mon,7=Sun
    if ($dow < 6) { // Mon-Fri
        if ($is_admin) {
            $row = $db->query("SELECT SUM(status='Present') AS p, SUM(status='Late') AS l, COUNT(*) AS total
                               FROM attendance WHERE date='$d'")->fetch_assoc();
        } else {
            if (!empty($assignment_ids)) {
                $assignment_ph = implode(',', array_fill(0, count($assignment_ids), '?'));
                $assignment_types = str_repeat('i', count($assignment_ids));
                $stmt = $db->prepare("SELECT SUM(status='Present') AS p, SUM(status='Late') AS l, COUNT(*) AS total FROM attendance WHERE date=? AND assignment_id IN ($assignment_ph)");
                $tmp = array_merge([$d], $assignment_ids);
                $stmt->bind_param('s'.$assignment_types, ...$tmp);
                $stmt->execute();
                $row = $stmt->get_result()->fetch_assoc();
                $stmt->close();
            } else {
                $row = ['p'=>0,'l'=>0,'total'=>0];
            }
        }
        $chart_data[] = [
            'date' => $d,
            'present' => (int)$row['p'],
            'late'    => (int)$row['l'],
            'total'   => $total_stu,
        ];
        $days_collected++;
    }
    $day_offset++;
}
$chart_data = array_reverse($chart_data);

// Devices (admin only)
$devices = [];
if ($is_admin) {
    $res = $db->query("SELECT id, device_code, name, location, status, last_seen FROM devices ORDER BY name");
    while ($r = $res->fetch_assoc()) {
        // Auto-offline devices not seen in 5 minutes
        if ($r['status'] === 'Online' && $r['last_seen'] && strtotime($r['last_seen']) < time() - 300) {
            $did = $r['id'];
            $db->query("UPDATE devices SET status='Offline' WHERE id=$did");
            $r['status'] = 'Offline';
        }
        $devices[] = $r;
    }
}

// Recent logs (admin only, or teacher's own actions)
$logs = [];
if ($is_admin) {
    $res = $db->query("SELECT user_label, action, details, result, created_at FROM activity_logs ORDER BY created_at DESC LIMIT 10");
    while ($r = $res->fetch_assoc()) $logs[] = $r;
} else {
    $stmt = $db->prepare("SELECT user_label, action, details, result, created_at FROM activity_logs WHERE user_id=? ORDER BY created_at DESC LIMIT 10");
    $stmt->bind_param('i', $uid);
    $stmt->execute();
    $res = $stmt->get_result();
    while ($r = $res->fetch_assoc()) $logs[] = $r;
    $stmt->close();
}

// Schedule
$sched = $is_admin ? get_schedule($db, $sec_id) : null;

// Student roll (all active students + their today status)
$roll = [];
if ($is_admin) {
    $res = $db->query("SELECT st.id, st.full_name, s.name AS section_name, a.status FROM students st LEFT JOIN sections s ON s.id=st.section_id LEFT JOIN attendance a ON a.student_id=st.id AND a.date='$today' WHERE st.is_active=1 ORDER BY st.full_name");
} else {
    if (!empty($assignment_ids)) {
        $assignment_ph = implode(',', array_fill(0, count($assignment_ids), '?'));
        $assignment_types = str_repeat('i', count($assignment_ids));
        $stmt = $db->prepare("SELECT st.id, st.full_name, s.name AS section_name, ts.subject_name, ts.id AS assignment_id, a.status
                              FROM teacher_sections ts
                              JOIN students st ON st.section_id=ts.section_id AND st.is_active=1
                              JOIN sections s ON s.id=st.section_id
                              LEFT JOIN attendance a ON a.student_id=st.id AND a.assignment_id=ts.id AND a.date=?
                              WHERE ts.id IN ($assignment_ph) ORDER BY s.name, ts.subject_name, st.full_name");
        $tmp = array_merge([$today], $assignment_ids);
        $stmt->bind_param('s'.$assignment_types, ...$tmp);
        $stmt->execute();
        $res = $stmt->get_result();
    }
}
if (isset($res)) while ($r = $res->fetch_assoc()) $roll[] = $r;

json_out([
    'total_students'    => $total_stu,
    'unique_students'   => $is_admin ? $total_stu : count($student_ids),
    'total_teachers'    => $total_tea,
    'present_today'     => $present,
    'late_today'        => $late,
    'absent_today'      => $absent,
    'excused_today'     => $excused,
    'not_scanned_today' => $not_scanned,
    'face_registered'   => (int)($bio['face'] ?? 0),
    'fp_registered'     => (int)($bio['fp']   ?? 0),
    'recent_attendance' => $recent_att,
    'recent_logs'       => $logs,
    'attendance_chart'  => $chart_data,
    'devices'           => $devices,
    'schedule'          => $sched,
    'assignments'       => $assignments,
    'roll'              => $roll,
]);
