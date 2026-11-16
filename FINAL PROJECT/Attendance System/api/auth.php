<?php
/**
 * auth.php — Login, logout, session check, forgot password.
 * POST /api/auth.php?action=login
 * POST /api/auth.php?action=logout
 * GET  /api/auth.php?action=me
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db     = get_db();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

function teacher_assignments(mysqli $db, int $user_id): array {
    $stmt = $db->prepare(
        "SELECT ts.id, ts.section_id, s.name AS section_name, s.grade_level, ts.subject_name,
                COALESCE(ts.day, sch.day, 'Monday - Friday') AS day,
                COALESCE(ts.start_time, sch.start_time) AS start_time,
                COALESCE(ts.late_after, sch.late_after) AS late_after,
                COALESCE(ts.end_time, sch.end_time) AS end_time
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         LEFT JOIN attendance_schedules sch ON sch.section_id = ts.section_id
         WHERE ts.user_id = ? AND ts.is_active = 1 ORDER BY s.name, ts.subject_name"
    );
    $stmt->bind_param('i', $user_id);
    $stmt->execute();
    $result = $stmt->get_result();
    $assignments = [];
    while ($row = $result->fetch_assoc()) $assignments[] = $row;
    $stmt->close();
    return $assignments;
}

if ($action === 'login' && $method === 'POST') {
    $raw = file_get_contents('php://input');
    $body = json_decode($raw, true);
    $body = is_array($body) ? $body : [];
    $ident = $body['username'] ?? ($body['user'] ?? ($_POST['username'] ?? ($_POST['user'] ?? '')));
    $pass  = $body['password'] ?? ($body['pass'] ?? ($_POST['password'] ?? ($_POST['pass'] ?? '')));

    if (!is_string($ident) || !is_string($pass)) {
        api_error('Enter your email/username and password.');
    }
    $ident = trim($ident);
    if ($ident === '' || $pass === '') api_error('Enter your email/username and password.');

    $stmt = $db->prepare("SELECT * FROM users WHERE (username = ? OR email = ?) LIMIT 1");
    $stmt->bind_param('ss', $ident, $ident);
    $stmt->execute();
    $user = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    $passwordValid = $user && $user['role'] !== 'Administrator'
        && password_verify($pass, $user['password_hash']);

    if (!$passwordValid) {
        log_action($db, null, $ident, 'LOGIN', "Failed login attempt for: $ident", 'Failed');
        api_error('Email, username, or password is incorrect.', 401);
    }
    if ($user['role'] === 'Teacher' && !(int)$user['is_active']) {
        log_action($db, (int)$user['id'], $user['full_name'], 'LOGIN', 'Login blocked for deactivated account.', 'Failed');
        api_error('Your account has been deactivated. Please contact the administrator for assistance.', 403);
    }

    // Create session (8-hour TTL)
    $token   = bin2hex(random_bytes(32));
    $expires = date('Y-m-d H:i:s', time() + 28800);
    $stmt = $db->prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)");
    $stmt->bind_param('sis', $token, $user['id'], $expires);
    $stmt->execute();
    $stmt->close();

    // Clean old sessions for this user
    $uid = $user['id'];
    $db->query("DELETE FROM sessions WHERE user_id = $uid AND expires_at < NOW()");

    // Get teacher's assigned section if Teacher
    $assignments = $user['role'] === 'Teacher' ? teacher_assignments($db, (int)$uid) : [];
    $primary_assignment = $assignments[0] ?? null;

    log_action($db, $user['id'], $user['full_name'], 'LOGIN', $user['full_name'] . ' signed in');

    setcookie('att_token', $token, [
        'expires'  => time() + 28800,
        'path'     => '/',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);

    json_out([
        'ok'           => true,
        'role'         => $user['role'],
        'full_name'    => $user['full_name'],
        'user_id'      => $user['id'],
        'token'        => $token,
        'section_name' => $primary_assignment['section_name'] ?? null,
        'subject_name' => $primary_assignment['subject_name'] ?? null,
        'section_id'   => $primary_assignment['section_id'] ?? null,
        'assignment_id' => $primary_assignment['id'] ?? null,
        'assignments' => $assignments,
    ]);
}

if ($action === 'logout' && $method === 'POST') {
    $token = $_COOKIE['att_token'] ?? '';
    if (!$token && function_exists('getallheaders')) {
        $headers = getallheaders();
        foreach ($headers as $k => $v) {
            if (strcasecmp($k, 'X-Session-Token') === 0) {
                $token = trim($v);
                break;
            }
        }
    }
    if (!$token) {
        $token = $_SERVER['HTTP_X_SESSION_TOKEN'] ?? ($_SERVER['REDIRECT_HTTP_X_SESSION_TOKEN'] ?? '');
    }
    if ($token) {
        $stmt = $db->prepare("SELECT user_id FROM sessions WHERE token = ?");
        $stmt->bind_param('s', $token);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if ($row) {
            $uid = $row['user_id'];
            $stmt2 = $db->prepare("SELECT full_name FROM users WHERE id = ?");
            $stmt2->bind_param('i', $uid);
            $stmt2->execute();
            $u = $stmt2->get_result()->fetch_assoc();
            $stmt2->close();
            log_action($db, $uid, $u['full_name'] ?? 'Unknown', 'LOGOUT', 'User signed out');
        }
        $stmt3 = $db->prepare("DELETE FROM sessions WHERE token = ?");
        $stmt3->bind_param('s', $token);
        $stmt3->execute();
        $stmt3->close();
    }
    setcookie('att_token', '', time() - 3600, '/');
    json_out(['ok' => true]);
}

if ($action === 'me' && $method === 'GET') {
    $user = require_auth($db);
    $assignments = $user['role'] === 'Teacher' ? teacher_assignments($db, (int)$user['id']) : [];
    $primary_assignment = $assignments[0] ?? null;
    json_out([
        'ok'           => true,
        'role'         => $user['role'],
        'full_name'    => $user['full_name'],
        'user_id'      => $user['id'],
        'section_name' => $primary_assignment['section_name'] ?? null,
        'subject_name' => $primary_assignment['subject_name'] ?? null,
        'section_id'   => $primary_assignment['section_id'] ?? null,
        'assignment_id' => $primary_assignment['id'] ?? null,
        'assignments' => $assignments,
    ]);
}

if ($action === 'forgot_password' && $method === 'POST') {
    $body = json_decode(file_get_contents('php://input'), true) ?? [];
    $email = trim($body['email'] ?? ($_POST['email'] ?? ''));
    if (!$email || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        api_error('Enter a valid email address.');
    }
    $stmt = $db->prepare("SELECT id, full_name, email FROM users WHERE email = ? LIMIT 1");
    $stmt->bind_param('s', $email);
    $stmt->execute();
    $u = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if ($u) {
        log_action($db, (int)$u['id'], $u['full_name'], 'PASSWORD_RESET_REQUEST', "Password reset requested for {$u['email']}");
    }
    json_out(['ok' => true, 'message' => 'If registered, a password reset link has been sent.']);
}

if ($action === 'reset_password' && $method === 'POST') {
    $body = json_decode(file_get_contents('php://input'), true) ?? [];
    $email = trim($body['email'] ?? ($_POST['email'] ?? ''));
    $pass  = $body['password'] ?? ($body['pass'] ?? ($_POST['password'] ?? ''));
    if (!$email || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        api_error('Valid email required.');
    }
    if (!is_string($pass) || strlen($pass) < 8) {
        api_error('Password must be at least 8 characters.');
    }
    $hash = password_hash($pass, PASSWORD_BCRYPT);
    $stmt = $db->prepare("UPDATE users SET password_hash = ? WHERE LOWER(email) = LOWER(?)");
    $stmt->bind_param('ss', $hash, $email);
    $stmt->execute();
    $stmt->close();

    $stmt2 = $db->prepare("SELECT id, full_name FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1");
    $stmt2->bind_param('s', $email);
    $stmt2->execute();
    $u = $stmt2->get_result()->fetch_assoc();
    $stmt2->close();
    if ($u) {
        log_action($db, (int)$u['id'], $u['full_name'], 'PASSWORD_RESET', "Password reset for {$email}");
    }
    json_out(['ok' => true, 'message' => 'Password reset successfully.']);
}

api_error('Unknown action.', 404);
