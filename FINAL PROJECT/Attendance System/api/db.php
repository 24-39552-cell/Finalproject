<?php
/**
 * db.php — Central database connection and auto-initialization.
 */

define('DB_HOST', getenv('DB_HOST') ?: 'localhost');
define('DB_USER', getenv('DB_USER') ?: 'root');
define('DB_PASS', getenv('DB_PASS') ?: '');
define('DB_NAME', getenv('DB_NAME') ?: 'student attendance');

// Supabase Cloud Configuration
define('SUPABASE_URL', getenv('SUPABASE_URL') ?: 'https://gkrpmhltitswdwcpjyem.supabase.co');
define('SUPABASE_KEY', getenv('SUPABASE_KEY') ?: 'sb_publishable_-iNrmwr-Ze4ey9qqsS11AQ_dh0QJDOk');

function get_db(): mysqli {
    static $db = null;
    if ($db !== null) return $db;

    try {
        $db = new mysqli(DB_HOST, DB_USER, DB_PASS, DB_NAME);
    } catch (mysqli_sql_exception $e) {
        try {
            $tmp = new mysqli(DB_HOST, DB_USER, DB_PASS);
            $tmp->query("CREATE DATABASE IF NOT EXISTS `" . DB_NAME . "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            $tmp->close();
            $db = new mysqli(DB_HOST, DB_USER, DB_PASS, DB_NAME);
        } catch (mysqli_sql_exception $e2) {
            http_response_code(503);
            die(json_encode(['error' => 'Database server unavailable: ' . $e2->getMessage()]));
        }
    }

    if ($db->connect_error) {
        http_response_code(503);
        die(json_encode(['error' => 'Could not connect to database.']));
    }

    $db->set_charset('utf8mb4');
    init_schema($db);
    return $db;
}

function init_schema(mysqli $db): void {
    $db->query("CREATE TABLE IF NOT EXISTS `users` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `username` VARCHAR(80) NOT NULL UNIQUE,
        `email` VARCHAR(180) NOT NULL UNIQUE,
        `password_hash` VARCHAR(255) NOT NULL,
        `role` ENUM('Administrator','Teacher') NOT NULL,
        `full_name` VARCHAR(180) NOT NULL,
        `is_active` TINYINT(1) NOT NULL DEFAULT 1,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX `idx_role` (`role`),
        INDEX `idx_active` (`is_active`)
    ) ENGINE=InnoDB");

    $db->query("CREATE TABLE IF NOT EXISTS `sessions` (
        `token` VARCHAR(128) NOT NULL PRIMARY KEY,
        `user_id` INT UNSIGNED NOT NULL,
        `expires_at` DATETIME NOT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
        INDEX `idx_user` (`user_id`),
        INDEX `idx_expires` (`expires_at`)
    ) ENGINE=InnoDB");

    $db->query("CREATE TABLE IF NOT EXISTS `sections` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `name` VARCHAR(100) NOT NULL,
        `subject_name` VARCHAR(120) NOT NULL DEFAULT '',
        `grade_level` VARCHAR(50) NOT NULL DEFAULT '',
        `school_year` VARCHAR(20) NOT NULL DEFAULT '',
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY `uq_section_grade_year` (`name`, `grade_level`, `school_year`),
        INDEX `idx_grade` (`grade_level`)
    ) ENGINE=InnoDB");

    $section_name_unique = $db->query(
        "SELECT index_name
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = 'sections' AND non_unique = 0
         GROUP BY index_name
         HAVING COUNT(*) = 1 AND MAX(column_name) = 'name'"
    );
    while ($index = $section_name_unique->fetch_assoc()) {
        $index_name = str_replace('`', '``', $index['index_name']);
        $db->query("ALTER TABLE `sections` DROP INDEX `$index_name`");
    }

    $section_grade_year_unique = $db->query(
        "SELECT index_name
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = 'sections' AND non_unique = 0
         GROUP BY index_name
         HAVING COUNT(*) = 3
            AND MAX(CASE WHEN seq_in_index = 1 THEN column_name END) = 'name'
            AND MAX(CASE WHEN seq_in_index = 2 THEN column_name END) = 'grade_level'
            AND MAX(CASE WHEN seq_in_index = 3 THEN column_name END) = 'school_year'"
    );
    if (!$section_grade_year_unique->fetch_assoc()) {
        $db->query("ALTER TABLE `sections`
                    ADD UNIQUE KEY `uq_section_grade_year` (`name`, `grade_level`, `school_year`)");
    }

    $subject_column = $db->query("SHOW COLUMNS FROM `sections` LIKE 'subject_name'");
    if (!$subject_column->fetch_assoc()) {
        $db->query("ALTER TABLE `sections` ADD COLUMN `subject_name` VARCHAR(120) NOT NULL DEFAULT '' AFTER `name`");
    }

    $db->query("CREATE TABLE IF NOT EXISTS `grade_subjects` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `grade_level` VARCHAR(50) NOT NULL,
        `subject_name` VARCHAR(120) NOT NULL,
        UNIQUE KEY `uq_grade_subject` (`grade_level`, `subject_name`),
        UNIQUE KEY `uq_grade_subject_mapping` (`id`, `grade_level`, `subject_name`)
    ) ENGINE=InnoDB");

    $global_subject_unique = $db->query(
        "SELECT index_name
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = 'grade_subjects' AND non_unique = 0
         GROUP BY index_name
         HAVING COUNT(*) = 1 AND MAX(column_name) = 'subject_name'"
    );
    while ($index = $global_subject_unique->fetch_assoc()) {
        $index_name = str_replace('`', '``', $index['index_name']);
        $db->query("ALTER TABLE `grade_subjects` DROP INDEX `$index_name`");
    }

    $grade_subject_unique = $db->query(
        "SELECT index_name
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = 'grade_subjects' AND non_unique = 0
         GROUP BY index_name
         HAVING COUNT(*) = 2
            AND MAX(CASE WHEN seq_in_index = 1 THEN column_name END) = 'grade_level'
            AND MAX(CASE WHEN seq_in_index = 2 THEN column_name END) = 'subject_name'"
    );
    if (!$grade_subject_unique->fetch_assoc()) {
        $db->query("ALTER TABLE `grade_subjects`
                    ADD UNIQUE KEY `uq_grade_subject` (`grade_level`, `subject_name`)");
    }

    $section_subject_id_column = $db->query("SHOW COLUMNS FROM `sections` LIKE 'grade_subject_id'");
    if (!$section_subject_id_column->fetch_assoc()) {
        $db->query("ALTER TABLE `sections` ADD COLUMN `grade_subject_id` INT UNSIGNED DEFAULT NULL");
    }

    $db->query("INSERT IGNORE INTO `grade_subjects` (`grade_level`, `subject_name`)
                SELECT DISTINCT TRIM(`grade_level`), TRIM(`subject_name`)
                FROM `sections`
                WHERE TRIM(`grade_level`) <> '' AND TRIM(`subject_name`) <> ''");
    $db->query("UPDATE `sections` s
                JOIN `grade_subjects` gs
                  ON gs.grade_level = s.grade_level AND gs.subject_name = s.subject_name
                SET s.grade_subject_id = gs.id
                WHERE s.grade_subject_id IS NULL");

    $section_subject_fk = $db->query(
        "SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sections'
           AND CONSTRAINT_NAME = 'fk_sections_grade_subject'"
    );
    if ($section_subject_fk->num_rows > 0) {
        $db->query("ALTER TABLE `sections` DROP FOREIGN KEY `fk_sections_grade_subject`");
    }
    $section_subject_mapping_fk = $db->query(
        "SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sections'
           AND CONSTRAINT_NAME = 'fk_sections_grade_subject_mapping'"
    );
    if ($section_subject_mapping_fk->num_rows === 0) {
        $db->query("ALTER TABLE `sections`
                    ADD CONSTRAINT `fk_sections_grade_subject_mapping`
                    FOREIGN KEY (`grade_subject_id`, `grade_level`, `subject_name`)
                    REFERENCES `grade_subjects` (`id`, `grade_level`, `subject_name`)
                    ON DELETE RESTRICT ON UPDATE CASCADE");
    }

    $db->query("CREATE TABLE IF NOT EXISTS `teacher_sections` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `user_id` INT UNSIGNED NOT NULL,
        `section_id` INT UNSIGNED NOT NULL,
        `subject_name` VARCHAR(120) NOT NULL DEFAULT '',
        `start_time` TIME DEFAULT NULL,
        `late_after` TIME DEFAULT NULL,
        `is_active` TINYINT(1) NOT NULL DEFAULT 1,
        UNIQUE KEY `uq_teacher_assignment` (`user_id`, `section_id`, `subject_name`),
        FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
        FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB");

    foreach ([
        'subject_name' => "VARCHAR(120) NOT NULL DEFAULT ''",
        'day' => "VARCHAR(100) NOT NULL DEFAULT 'Monday - Friday'",
        'start_time' => 'TIME DEFAULT NULL',
        'late_after' => 'TIME DEFAULT NULL',
        'end_time' => 'TIME DEFAULT NULL',
        'is_active' => 'TINYINT(1) NOT NULL DEFAULT 1',
    ] as $column => $definition) {
        $column_result = $db->query("SHOW COLUMNS FROM `teacher_sections` LIKE '$column'");
        if (!$column_result->fetch_assoc()) {
            $db->query("ALTER TABLE `teacher_sections` ADD COLUMN `$column` $definition");
        }
    }

    $db->query("INSERT IGNORE INTO `grade_subjects` (`grade_level`, `subject_name`)
                SELECT DISTINCT TRIM(s.`grade_level`), TRIM(ts.`subject_name`)
                FROM `teacher_sections` ts
                JOIN `sections` s ON s.`id` = ts.`section_id`
                WHERE TRIM(s.`grade_level`) <> '' AND TRIM(ts.`subject_name`) <> ''");

    $db->query("CREATE TABLE IF NOT EXISTS `section_subjects` (
        `section_id` INT UNSIGNED NOT NULL,
        `grade_subject_id` INT UNSIGNED NOT NULL,
        PRIMARY KEY (`section_id`, `grade_subject_id`),
        FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON DELETE CASCADE,
        FOREIGN KEY (`grade_subject_id`) REFERENCES `grade_subjects`(`id`) ON DELETE RESTRICT
    ) ENGINE=InnoDB");
    $global_section_subject_unique = $db->query(
        "SELECT index_name
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = 'section_subjects' AND non_unique = 0
         GROUP BY index_name
         HAVING COUNT(*) = 1 AND MAX(column_name) = 'grade_subject_id'"
    );
    while ($index = $global_section_subject_unique->fetch_assoc()) {
        $index_name = str_replace('`', '``', $index['index_name']);
        $db->query("ALTER TABLE `section_subjects` DROP INDEX `$index_name`");
    }

    $section_subject_key_column = $db->query(
        "SHOW COLUMNS FROM `section_subjects` LIKE 'subject_key'"
    )->fetch_assoc();
    if (!$section_subject_key_column) {
        $db->query("ALTER TABLE `section_subjects` ADD COLUMN `subject_key` VARCHAR(120) DEFAULT NULL");
    }
    $db->query("INSERT IGNORE INTO `section_subjects` (`section_id`, `grade_subject_id`, `subject_key`)
                SELECT s.`id`, gs.`id`, LOWER(TRIM(gs.`subject_name`))
                FROM `sections` s
                JOIN `grade_subjects` gs ON gs.id = s.`grade_subject_id`
                WHERE s.`grade_subject_id` IS NOT NULL");
    $db->query("INSERT IGNORE INTO `section_subjects` (`section_id`, `grade_subject_id`, `subject_key`)
                SELECT DISTINCT ts.`section_id`, gs.`id`, LOWER(TRIM(gs.`subject_name`))
                FROM `teacher_sections` ts
                JOIN `sections` s ON s.`id` = ts.`section_id`
                JOIN `grade_subjects` gs
                  ON gs.`grade_level` = s.`grade_level`
                 AND gs.`subject_name` = ts.`subject_name`
                WHERE TRIM(ts.`subject_name`) <> ''");
    $db->query("UPDATE `section_subjects` ss
                JOIN `grade_subjects` gs ON gs.id = ss.grade_subject_id
                SET ss.subject_key = LOWER(TRIM(gs.subject_name))
                WHERE ss.subject_key IS NULL OR ss.subject_key = ''");
    $db->query("DELETE ss FROM `section_subjects` ss
                JOIN `section_subjects` duplicate_ss
                  ON duplicate_ss.section_id = ss.section_id
                 AND duplicate_ss.subject_key = ss.subject_key
                 AND duplicate_ss.grade_subject_id < ss.grade_subject_id");
    if (!$section_subject_key_column || $section_subject_key_column['Null'] === 'YES') {
        $db->query("ALTER TABLE `section_subjects` MODIFY COLUMN `subject_key` VARCHAR(120) NOT NULL");
    }
    $section_subject_unique = $db->query(
        "SHOW INDEX FROM `section_subjects` WHERE Key_name = 'uq_section_subject_key'"
    );
    if ($section_subject_unique->num_rows === 0) {
        $db->query("ALTER TABLE `section_subjects`
                    ADD UNIQUE KEY `uq_section_subject_key` (`section_id`, `subject_key`)");
    }

    $old_assignment_index = $db->query("SHOW INDEX FROM `teacher_sections` WHERE Key_name = 'uq_teacher_section'");
    if ($old_assignment_index->num_rows > 0) {
        $db->query("ALTER TABLE `teacher_sections` DROP INDEX `uq_teacher_section`");
    }
    $assignment_index = $db->query("SHOW INDEX FROM `teacher_sections` WHERE Key_name = 'uq_teacher_assignment'");
    if ($assignment_index->num_rows === 0) {
        $db->query("ALTER TABLE `teacher_sections` ADD UNIQUE KEY `uq_teacher_assignment` (`user_id`, `section_id`, `subject_name`)");
    }
    $db->query("CREATE TABLE IF NOT EXISTS `students` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `student_id` VARCHAR(30) NOT NULL UNIQUE,
        `full_name` VARCHAR(180) NOT NULL,
        `section_id` INT UNSIGNED DEFAULT NULL,
        `school_year` VARCHAR(20) NOT NULL DEFAULT '',
        `is_active` TINYINT(1) NOT NULL DEFAULT 1,
        `face_registered` TINYINT(1) NOT NULL DEFAULT 0,
        `fingerprint_registered` TINYINT(1) NOT NULL DEFAULT 0,
        `fingerprint_template_id` VARCHAR(20) DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON DELETE SET NULL,
        INDEX `idx_section` (`section_id`),
        INDEX `idx_active` (`is_active`)
    ) ENGINE=InnoDB");

    $gender_col = $db->query("SHOW COLUMNS FROM `students` LIKE 'gender'");
    if ($gender_col && $gender_col->num_rows === 0) {
        $db->query("ALTER TABLE `students` ADD COLUMN `gender` VARCHAR(20) DEFAULT NULL AFTER `full_name`");
    }

    $db->query("CREATE TABLE IF NOT EXISTS `devices` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `device_key` VARCHAR(64) NOT NULL UNIQUE,
        `device_code` VARCHAR(20) NOT NULL UNIQUE,
        `name` VARCHAR(100) NOT NULL,
        `location` VARCHAR(180) NOT NULL DEFAULT '',
        `status` ENUM('Online','Offline','Error','Maintenance') NOT NULL DEFAULT 'Offline',
        `last_seen` DATETIME DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX `idx_status` (`status`)
    ) ENGINE=InnoDB");

    $db->query("CREATE TABLE IF NOT EXISTS `attendance_schedules` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `section_id` INT UNSIGNED DEFAULT NULL,
        `day` VARCHAR(100) NOT NULL DEFAULT 'Monday - Friday',
        `start_time` TIME NOT NULL DEFAULT '07:30:00',
        `late_after` TIME NOT NULL DEFAULT '07:45:00',
        `end_time` TIME DEFAULT '09:30:00',
        `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY `uq_section` (`section_id`),
        FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB");

    foreach ([
        'day' => "VARCHAR(100) NOT NULL DEFAULT 'Monday - Friday'",
        'end_time' => "TIME DEFAULT '09:30:00'"
    ] as $column => $definition) {
        $column_result = $db->query("SHOW COLUMNS FROM `attendance_schedules` LIKE '$column'");
        if (!$column_result->fetch_assoc()) {
            $db->query("ALTER TABLE `attendance_schedules` ADD COLUMN `$column` $definition");
        }
    }

    $db->query("UPDATE teacher_sections ts
                JOIN sections s ON s.id = ts.section_id
                LEFT JOIN attendance_schedules sc ON sc.section_id = ts.section_id
                SET ts.subject_name = COALESCE(NULLIF(s.subject_name, ''), 'General'),
                    ts.start_time = COALESCE(ts.start_time, sc.start_time),
                    ts.late_after = COALESCE(ts.late_after, sc.late_after)
                WHERE ts.subject_name = '' OR ts.start_time IS NULL OR ts.late_after IS NULL");

    $db->query("CREATE TABLE IF NOT EXISTS `attendance` (
        `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `student_id` INT UNSIGNED NOT NULL,
        `assignment_id` INT UNSIGNED DEFAULT NULL,
        `date` DATE NOT NULL,
        `time_in` TIME DEFAULT NULL,
        `status` ENUM('Present','Late','Absent','Excused') NOT NULL,
        `method` ENUM('Facial Recognition','Fingerprint','Manual') NOT NULL DEFAULT 'Manual',
        `device_id` INT UNSIGNED DEFAULT NULL,
        `corrected_by` INT UNSIGNED DEFAULT NULL,
        `corrected_at` DATETIME DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY `uq_attendance_assignment` (`student_id`, `date`, `assignment_id`),
        FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE CASCADE,
        FOREIGN KEY (`assignment_id`) REFERENCES `teacher_sections`(`id`) ON DELETE SET NULL,
        FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON DELETE SET NULL,
        FOREIGN KEY (`corrected_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
        INDEX `idx_date` (`date`),
        INDEX `idx_status` (`status`)
    ) ENGINE=InnoDB");

    $attendance_assignment_column = $db->query("SHOW COLUMNS FROM `attendance` LIKE 'assignment_id'");
    if (!$attendance_assignment_column->fetch_assoc()) {
        $db->query("ALTER TABLE `attendance` ADD COLUMN `assignment_id` INT UNSIGNED DEFAULT NULL AFTER `student_id`");
        $db->query("ALTER TABLE `attendance` ADD CONSTRAINT `fk_attendance_assignment` FOREIGN KEY (`assignment_id`) REFERENCES `teacher_sections`(`id`) ON DELETE SET NULL");
    }
    $old_attendance_index = $db->query("SHOW INDEX FROM `attendance` WHERE Key_name = 'uq_student_date'");
    if ($old_attendance_index->num_rows > 0) {
        $db->query("ALTER TABLE `attendance` DROP INDEX `uq_student_date`");
    }
    $attendance_index = $db->query("SHOW INDEX FROM `attendance` WHERE Key_name = 'uq_attendance_assignment'");
    if ($attendance_index->num_rows === 0) {
        $db->query("ALTER TABLE `attendance` ADD UNIQUE KEY `uq_attendance_assignment` (`student_id`, `date`, `assignment_id`)");
    }

    $db->query("CREATE TABLE IF NOT EXISTS `activity_logs` (
        `id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        `user_id` INT UNSIGNED DEFAULT NULL,
        `user_label` VARCHAR(180) NOT NULL DEFAULT 'System',
        `action` VARCHAR(100) NOT NULL,
        `details` TEXT NOT NULL DEFAULT '',
        `result` ENUM('Success','Failed') NOT NULL DEFAULT 'Success',
        `ip_address` VARCHAR(45) DEFAULT NULL,
        `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL,
        INDEX `idx_action` (`action`),
        INDEX `idx_created` (`created_at`),
        INDEX `idx_user` (`user_id`)
    ) ENGINE=InnoDB");

}

function json_out(mixed $data, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function api_error(string $msg, int $code = 400): never {
    json_out(['error' => $msg], $code);
}

function require_auth(mysqli $db): array {
    $token = $_COOKIE['att_token'] ?? '';
    if (!$token && function_exists('getallheaders')) {
        $headers = getallheaders();
        foreach ($headers as $k => $v) {
            if (strcasecmp($k, 'X-Session-Token') === 0) {
                $token = trim($v);
                break;
            }
            if (strcasecmp($k, 'Authorization') === 0) {
                $token = trim(str_ireplace('Bearer ', '', $v));
                break;
            }
        }
    }
    if (!$token) {
        $token = $_SERVER['HTTP_X_SESSION_TOKEN'] ?? ($_SERVER['REDIRECT_HTTP_X_SESSION_TOKEN'] ?? '');
    }
    if (!$token) api_error('Not authenticated.', 401);
    $stmt = $db->prepare("SELECT u.*, s.token FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > NOW() AND (u.is_active = 1 OR u.role = 'Administrator')");
    $stmt->bind_param('s', $token);
    $stmt->execute();
    $user = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$user) api_error('Session expired or invalid. Please log in again.', 401);
    return $user;
}

function require_role(array $user, string $role): void {
    if ($user['role'] !== $role) api_error('Access denied.', 403);
}

function log_action(mysqli $db, ?int $user_id, string $user_label, string $action, string $details, string $result = 'Success'): void {
    $ip = $_SERVER['REMOTE_ADDR'] ?? null;
    $stmt = $db->prepare("INSERT INTO activity_logs (user_id,user_label,action,details,result,ip_address) VALUES (?,?,?,?,?,?)");
    $stmt->bind_param('isssss', $user_id, $user_label, $action, $details, $result, $ip);
    $stmt->execute();
    $stmt->close();
}

function get_schedule(mysqli $db, ?int $section_id): ?array {
    if ($section_id) {
        $stmt = $db->prepare("SELECT day, start_time, late_after, end_time FROM attendance_schedules WHERE section_id = ?");
        $stmt->bind_param('i', $section_id);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if ($row) return $row;
    }
    return null;
}

header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
