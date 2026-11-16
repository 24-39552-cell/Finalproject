<?php
/**
 * subjects.php — Manage the subject catalog for each grade level.
 */
require_once __DIR__ . '/db.php';
header('Content-Type: application/json; charset=utf-8');

$db = get_db();
$user = require_auth($db);
$method = $_SERVER['REQUEST_METHOD'];
$id = isset($_GET['id']) ? (int)$_GET['id'] : 0;

if ($method === 'GET') {
    $result = $db->query(
        "SELECT id, grade_level, subject_name FROM grade_subjects
         ORDER BY grade_level, subject_name"
    );
    $rows = [];
    while ($row = $result->fetch_assoc()) $rows[] = $row;
    json_out($rows);
}

if ($user['role'] !== 'Administrator') api_error('Access denied.', 403);

if ($method === 'POST') {
    $body = json_decode(file_get_contents('php://input'), true) ?? [];
    $grade = trim((string)($body['grade_level'] ?? ''));
    $subject = trim((string)($body['subject_name'] ?? ''));
    $gradeLength = preg_match_all('/./us', $grade, $gradeChars);
    $subjectLength = preg_match_all('/./us', $subject, $subjectChars);
    if ($grade === '' || $gradeLength === false || $gradeLength > 50) {
        api_error('Enter a grade level of up to 50 characters.');
    }
    if ($subject === '' || $subjectLength === false || $subjectLength > 120) {
        api_error('Enter a subject name of up to 120 characters.');
    }

    $stmt = $db->prepare(
        "INSERT INTO grade_subjects (grade_level, subject_name) VALUES (?, ?)"
    );
    try {
        $stmt->bind_param('ss', $grade, $subject);
        $stmt->execute();
    } catch (mysqli_sql_exception $error) {
        $stmt->close();
        if ($error->getCode() === 1062) api_error('That subject is already added for this grade level.');
        api_error('Could not save the grade subject.');
    }
    $newId = $db->insert_id;
    $stmt->close();
    json_out(['ok' => true, 'id' => $newId], 201);
}

if ($method === 'DELETE' && $id > 0) {
    $assigned = $db->prepare(
        "SELECT COUNT(*) AS assignment_count
         FROM teacher_sections ts
         JOIN sections s ON s.id = ts.section_id
         JOIN grade_subjects gs
           ON gs.grade_level = s.grade_level
          AND gs.subject_name = ts.subject_name
         WHERE gs.id = ?"
    );
    $assigned->bind_param('i', $id);
    $assigned->execute();
    $assignmentCount = (int)$assigned->get_result()->fetch_assoc()['assignment_count'];
    $assigned->close();
    if ($assignmentCount > 0) {
        api_error('This grade subject is used by a teacher assignment. Update that assignment first.');
    }

    $stmt = $db->prepare("DELETE FROM grade_subjects WHERE id = ?");
    try {
        $stmt->bind_param('i', $id);
        $stmt->execute();
    } catch (mysqli_sql_exception $error) {
        $stmt->close();
        if ($error->getCode() === 1451) {
            api_error('This grade subject is used by a section. Update or remove that section first.');
        }
        api_error('Could not remove the grade subject.');
    }
    $stmt->close();
    json_out(['ok' => true]);
}

api_error('Method not allowed.', 405);
