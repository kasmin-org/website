<?php
/*
 * One-time deployment script of the Kasmin website (README, section "Deployment"; caller: scripts/zip-deploy.sh).
 *
 * For every deployment the workflow uploads via FTPS into the document root:
 *   <48 random characters>.php      this script, with WORK_DIR filled in
 *   .kasmin-deploy-<32 random>/     the working folder WORK_DIR, never served (its own .htaccess denies all, and the
 *                                   site's .htaccess forbids every .kasmin-deploy-* path)
 *       .htaccess                   deny all
 *       credential.json             {"hash": sha256 of the one-time token, "expires": unix time, "script": file name}
 *       site.zip                    the built site (dist/) plus the state file of FTP-Deploy-Action
 * and then calls this script over HTTPS, POST only: action=probe, then action=step until "done" (or action=abort).
 *
 * Every call needs the current token. A token works once: each answer hands out the next one, and only its SHA-256
 * hash is stored. Wrong tokens are counted; after 5 the deployment removes itself. After "expires" every call removes
 * the deployment. The script removes the working folder and itself when it is done, on every failure and on abort.
 *
 * Steps (each call does as much as fits into the time budget, so the PHP time limit does not matter):
 *   verify   – limits and every entry of the ZIP: no "..", no absolute paths, no symbolic links, no PHP files
 *   extract  – into WORK_DIR/staging/
 *   swap     – per top-level entry: the current one goes to WORK_DIR/trash/, the new one takes its place (rename(),
 *              the same file system, so each takes microseconds; a file such as .htaccess is replaced atomically).
 *              Top-level entries of the previous build that the new one does not have go to the trash as well.
 *              Any error: everything is moved back, the previous site stays. Every move is written to the journal
 *              in state.json before it is made, so even a call killed in the middle of the swap is undone: by the
 *              next call, whatever its token (the swap always starts a call of its own).
 *   clean    – delete the trash, the staging folder, the ZIP, working folders of aborted deployments, then
 *              the working folder and this script.
 *
 * What may be removed: only top-level entries of the new build (they are replaced) and top-level entries of the
 * previous build, as listed in its .ftp-deploy-sync-state.json. Everything else in the document root stays, and the
 * keep list (is_kept() below) is never touched – the ZIP must not contain it either.
 *
 * Plain PHP 7.4+, only the ZipArchive class (extension zip) and hash().
 */
declare(strict_types=1);

const WORK_DIR = '__KASMIN_DEPLOY_WORK_DIR__';

// Limits (the site in December 2026: a 63 MB ZIP, 224 MB and 9,400 entries unpacked).
const MAX_ZIP_BYTES = 1024 * 1024 * 1024;      // 1 GiB
const MAX_TOTAL_BYTES = 2048 * 1024 * 1024;    // 2 GiB unpacked
const MAX_FILE_BYTES = 256 * 1024 * 1024;      // 256 MiB per file
const MAX_ENTRIES = 100000;
const MAX_PATH_LENGTH = 400;
const MAX_DEPTH = 24;
const MAX_WRONG_TOKENS = 5;
const STATE_FILE = '.ftp-deploy-sync-state.json'; // FTP-Deploy-Action's list of the deployed files (the fallback)

/** Top-level names that a deployment never moves, replaces or deletes (README: "Kept on the server"). */
function is_kept(string $name): bool
{
    static $exact = [
        '.well-known',          // ACME challenges of the host's Let's Encrypt, security.txt and the like
        '.ftpquota',            // quota file of the FTP server
        '.user.ini', 'php.ini', // PHP settings of the host
        '.htpasswd',            // password files
        'cgi-bin',              // created by some hosts
        'logs', 'log', 'error_log', 'php_errors.log',
        'node_modules',         // excluded by FTP-Deploy-Action (default "exclude")
    ];
    return in_array($name, $exact, true)
        || preg_match('/\.log$/i', $name) === 1
        || strncmp($name, '.git', 4) === 0                   // .git, .gitignore, .github … (excluded by FTP-Deploy-Action)
        || strncmp($name, '.kasmin-deploy-', 15) === 0       // working folders of this and of other deployments
        || $name === basename(__FILE__);                     // this script
}

final class DeployError extends RuntimeException
{
}

$GLOBALS['zd'] = ['finished' => false, 'state' => null];

function respond(int $status, array $body): void
{
    $GLOBALS['zd']['finished'] = true;
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex');
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR), "\n";
    exit;
}

@ini_set('display_errors', '0');
ignore_user_abort(true);
$docroot = __DIR__;
$self = basename(__FILE__);

if (PHP_SAPI === 'cli') {
    return; // loaded by the tests (tests/deploy-php.test.mjs): the functions only, no request
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, ['ok' => false, 'error' => 'POST only']);
}
if (preg_match('/^\.kasmin-deploy-[A-Za-z0-9]{32}$/', WORK_DIR) !== 1) {
    respond(500, ['ok' => false, 'error' => 'not configured']);
}
$work = $docroot . '/' . WORK_DIR;
if (!is_dir($work) || is_link($work)) {
    @unlink(__FILE__); // a leftover without its deployment
    respond(410, ['ok' => false, 'error' => 'no deployment']);
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers

function read_json(string $file, int $maxBytes = 1048576): ?array
{
    if (!is_file($file) || is_link($file) || filesize($file) > $maxBytes) {
        return null;
    }
    $data = json_decode((string) file_get_contents($file), true);
    return is_array($data) ? $data : null;
}

function write_json(string $file, array $data): void
{
    $tmp = $file . '.tmp';
    $json = json_encode($data, JSON_UNESCAPED_SLASHES);
    if ($json === false || file_put_contents($tmp, $json) !== strlen($json) || !rename($tmp, $file)) {
        throw new DeployError('cannot write ' . basename($file));
    }
}

function save_state(): void
{
    write_json($GLOBALS['work'] . '/state.json', $GLOBALS['zd']['state']);
}

/**
 * Deletes a working folder of a deployment (.kasmin-deploy-…) or something inside it; symbolic links are deleted as
 * links, never followed. Refuses every other path. False if the deadline came first.
 */
function remove_tree(string $path, float $deadline = INF): bool
{
    $rel = substr($path, strlen($GLOBALS['docroot']) + 1);
    if (strpos($path, $GLOBALS['docroot'] . '/') !== 0
        || preg_match('#^\.kasmin-deploy-[A-Za-z0-9]{32}(/|$)#', $rel) !== 1 || strpos('/' . $rel . '/', '/../') !== false) {
        throw new DeployError('refusing to delete outside a working folder');
    }
    if (is_link($path) || is_file($path)) {
        return @unlink($path) || !exists($path);
    }
    if (!is_dir($path)) {
        return true;
    }
    $items = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($path, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    $count = 0;
    foreach ($items as $item) {
        $p = $item->getPathname();
        if ($item->isLink() || !$item->isDir()) {
            @unlink($p);
        } else {
            @rmdir($p);
        }
        if (++$count % 200 === 0 && microtime(true) > $deadline) {
            return false;
        }
    }
    @rmdir($path);
    return !exists($path);
}

/** Removes the deployment: working folder (unless the trash must be kept) and this script. Never the site. */
function remove_deployment(bool $keepTrash = false): void
{
    $work = $GLOBALS['work'];
    if ($keepTrash) {
        // Only the secrets and the bulk; the trash holds parts of the previous site that could not be put back.
        foreach (['credential.json', 'state.json', 'site.zip'] as $f) {
            @unlink($work . '/' . $f);
        }
        remove_tree($work . '/staging');
    } else {
        remove_tree($work);
    }
    @unlink(__FILE__);
}

/** Splits and checks a path of the ZIP. Returns [segments, isDirectory]. */
function check_path(string $name): array
{
    $isDir = substr($name, -1) === '/';
    $path = $isDir ? substr($name, 0, -1) : $name;
    if ($path === '' || strlen($name) > MAX_PATH_LENGTH) {
        throw new DeployError('invalid path length: ' . json_encode($name));
    }
    if (preg_match('//u', $path) !== 1 || preg_match('/[\x00-\x1f\x7f\\\\:*?"<>|]/', $path) === 1) {
        throw new DeployError('invalid characters in path: ' . json_encode($name));
    }
    if ($path[0] === '/') {
        throw new DeployError('absolute path: ' . json_encode($name));
    }
    $segments = explode('/', $path);
    if (count($segments) > MAX_DEPTH) {
        throw new DeployError('path too deep: ' . json_encode($name));
    }
    foreach ($segments as $s) {
        if ($s === '' || $s === '.' || $s === '..' || strlen($s) > 255) {
            throw new DeployError('invalid path segment in ' . json_encode($name));
        }
    }
    $base = end($segments);
    // Also "x.php.txt" and "x.php.": with AddHandler, Apache runs every file that has .php among its extensions.
    if (!$isDir && preg_match('/\.(php\d*|phtml|phar|phps|pht|cgi|fcgi|pl|py|sh|shtml?|stm)(\.|$)/i', $base) === 1) {
        throw new DeployError('server-side scripts are not allowed: ' . json_encode($name));
    }
    // Server and PHP configuration: only the site's own .htaccess at the top level (a .htaccess in a folder could
    // turn .html files into PHP scripts).
    $lower = strtolower($base);
    if (in_array($lower, ['.user.ini', 'php.ini', '.htpasswd'], true) || ($lower === '.htaccess' && count($segments) > 1)) {
        throw new DeployError('server configuration is not allowed here: ' . json_encode($name));
    }
    $top = $segments[0];
    if (is_kept($top) || ($top === STATE_FILE && count($segments) > 1)) {
        throw new DeployError('the ZIP must not contain ' . json_encode($top) . ' (kept on the server)');
    }
    return [$segments, $isDir];
}

/** Top-level names of the previous build, from FTP-Deploy-Action's state file (written by both deploy methods). */
function previous_top_level(string $docroot): array
{
    $data = read_json($docroot . '/' . STATE_FILE, 64 * 1048576);
    $names = [];
    foreach (($data['data'] ?? []) as $item) {
        $top = explode('/', (string) ($item['name'] ?? ''))[0];
        if ($top !== '' && $top !== '.' && $top !== '..' && preg_match('/[\x00-\x1f\\\\]/', $top) !== 1 && !is_kept($top)) {
            $names[$top] = true;
        }
    }
    return array_keys($names);
}

function move(string $from, string $to): void
{
    if (!@rename($from, $to)) {
        $e = error_get_last();
        // The message without paths: the log of the workflow is public.
        $reason = $e ? preg_replace('/^rename\([^)]*\):\s*/', '', $e['message']) : 'unknown';
        throw new DeployError('rename failed: ' . basename($from) . ' → ' . basename(dirname($to)) . '/' . basename($to)
            . ' (' . $reason . ')');
    }
}

function exists(string $p): bool
{
    return file_exists($p) || is_link($p);
}

function zip_entry_type(ZipArchive $zip, int $i): int
{
    $opsys = 0;
    $attr = 0;
    if (!$zip->getExternalAttributesIndex($i, $opsys, $attr)) {
        throw new DeployError('cannot read the attributes of entry ' . $i);
    }
    return $opsys === ZipArchive::OPSYS_UNIX ? (($attr >> 16) & 0xF000) : 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Steps

function step_verify(string $zipFile, string $work): void
{
    $st = &$GLOBALS['zd']['state'];
    $t = microtime(true);
    if (!is_file($zipFile) || is_link($zipFile)) {
        throw new DeployError('site.zip missing');
    }
    $size = filesize($zipFile);
    if ($size > MAX_ZIP_BYTES) {
        throw new DeployError("ZIP too large: $size bytes");
    }
    $zip = new ZipArchive();
    $rc = $zip->open($zipFile, ZipArchive::CHECKCONS | (defined('ZipArchive::RDONLY') ? ZipArchive::RDONLY : 0));
    if ($rc !== true) {
        throw new DeployError("not a valid ZIP (error $rc)");
    }
    $n = $zip->numFiles;
    if ($n < 1 || $n > MAX_ENTRIES) {
        throw new DeployError("entry count out of range: $n");
    }
    $total = 0;
    $files = [];
    $dirs = [];
    $top = [];
    for ($i = 0; $i < $n; $i++) {
        $s = $zip->statIndex($i);
        if ($s === false) {
            throw new DeployError("cannot read entry $i");
        }
        [$segments, $isDir] = check_path($s['name']);
        $type = zip_entry_type($zip, $i);
        if ($type === 0xA000) {
            throw new DeployError('symbolic links are not allowed: ' . json_encode($s['name']));
        }
        if (!in_array($type, [0, 0x8000, 0x4000], true)) {
            throw new DeployError('only files and folders are allowed: ' . json_encode($s['name']));
        }
        if (($s['encryption_method'] ?? 0) !== 0) {
            throw new DeployError('encrypted entry: ' . json_encode($s['name']));
        }
        if ($s['size'] > MAX_FILE_BYTES) {
            throw new DeployError('file too large: ' . json_encode($s['name']));
        }
        $total += $s['size'];
        if ($total > MAX_TOTAL_BYTES) {
            throw new DeployError('unpacked size above the limit');
        }
        $path = implode('/', $segments);
        if ($isDir) {
            $dirs[$path] = true;
        } elseif (isset($files[$path])) {
            throw new DeployError('duplicate entry: ' . json_encode($path));
        } else {
            $files[$path] = true;
        }
        for ($k = 1; $k < count($segments); $k++) {
            $dirs[implode('/', array_slice($segments, 0, $k))] = true;
        }
        $top[$segments[0]] = true;
    }
    foreach ($files as $path => $_) {
        if (isset($dirs[$path])) {
            throw new DeployError('entry is both a file and a folder: ' . json_encode($path));
        }
    }
    if (!isset($files['index.html'])) {
        throw new DeployError('the ZIP has no index.html at its top level');
    }
    $zip->close();
    $free = @disk_free_space($work);
    if (is_float($free) && $free < $total + 50 * 1048576) {
        throw new DeployError('not enough disk space');
    }
    if (!@mkdir($work . '/staging') || !@mkdir($work . '/trash')) {
        throw new DeployError('cannot create the staging and trash folders');
    }
    $st['zip'] = ['size' => $size, 'mtime' => filemtime($zipFile)];
    $st['entries'] = $n;
    $st['bytes'] = $total;
    $st['top'] = array_keys($top);
    $st['next'] = 0;
    $st['done_bytes'] = 0;
    $st['phase'] = 'extract';
    $st['timings']['verify_s'] = round(microtime(true) - $t, 3);
}

function step_extract(string $zipFile, string $work, float $deadline): void
{
    $st = &$GLOBALS['zd']['state'];
    $t = microtime(true);
    clearstatcache();
    if (filesize($zipFile) !== $st['zip']['size'] || filemtime($zipFile) !== $st['zip']['mtime']) {
        throw new DeployError('site.zip changed during the deployment');
    }
    $zip = new ZipArchive();
    if ($zip->open($zipFile, defined('ZipArchive::RDONLY') ? ZipArchive::RDONLY : 0) !== true || $zip->numFiles !== $st['entries']) {
        throw new DeployError('cannot reopen site.zip');
    }
    $staging = $work . '/staging';
    $buffer = 1048576;
    for ($i = $st['next']; $i < $st['entries']; $i++) {
        if (microtime(true) > $deadline) {
            break;
        }
        $s = $zip->statIndex($i);
        [$segments, $isDir] = check_path($s['name']); // checked again: the paths are never trusted
        if (zip_entry_type($zip, $i) === 0xA000) {
            throw new DeployError('symbolic link in the ZIP');
        }
        $dest = $staging . '/' . implode('/', $segments);
        $dir = $isDir ? $dest : dirname($dest);
        if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
            throw new DeployError('cannot create folder ' . implode('/', $segments));
        }
        if ($isDir) {
            continue;
        }
        $in = method_exists($zip, 'getStreamIndex') ? $zip->getStreamIndex($i) : $zip->getStream($s['name']);
        $out = @fopen($dest, 'xb'); // x: never through an existing file or link
        if (!$in || !$out) {
            throw new DeployError('cannot extract ' . json_encode($s['name']));
        }
        $crc = hash_init('crc32b');
        $written = 0;
        while (!feof($in)) {
            $chunk = fread($in, $buffer);
            if ($chunk === false) {
                throw new DeployError('read error in ' . json_encode($s['name']));
            }
            $written += strlen($chunk);
            if ($written > $s['size']) {
                throw new DeployError('entry larger than declared: ' . json_encode($s['name']));
            }
            hash_update($crc, $chunk);
            if (fwrite($out, $chunk) !== strlen($chunk)) {
                throw new DeployError('write error (disk full?) at ' . json_encode($s['name']));
            }
        }
        fclose($in);
        if (!fclose($out) || $written !== $s['size'] || hexdec(hash_final($crc)) !== ($s['crc'] & 0xFFFFFFFF)) {
            throw new DeployError('damaged entry: ' . json_encode($s['name']));
        }
        $st['done_bytes'] += $written;
    }
    $zip->close();
    $st['next'] = $i;
    $st['timings']['extract_s'] = round(($st['timings']['extract_s'] ?? 0) + microtime(true) - $t, 3);
    if ($i >= $st['entries']) {
        foreach ($st['top'] as $top) {
            if (!exists($staging . '/' . $top)) {
                throw new DeployError('extraction incomplete');
            }
        }
        $st['phase'] = 'swap';
    }
}

/** Swaps the site. Journal entries are undone in reverse order on any error. */
function step_swap(string $docroot, string $work): void
{
    $st = &$GLOBALS['zd']['state'];
    $journal = &$st['journal'];
    $t = microtime(true);
    $staging = $work . '/staging';
    $trash = $work . '/trash';
    $new = $st['top'];
    // Configuration last: the redirects of the new .htaccess point to the new pages; the state file at the very end.
    usort($new, function ($a, $b) {
        $rank = function ($n) {
            return $n === STATE_FILE ? 2 : ($n === '.htaccess' ? 1 : 0);
        };
        return [$rank($a), $a] <=> [$rank($b), $b];
    });
    $remove = array_values(array_diff(previous_top_level($docroot), $new));
    $st['phase'] = 'swapping';
    $journal = [];
    save_state();
    foreach ($new as $e) {
        $live = $docroot . '/' . $e;
        $next = $staging . '/' . $e;
        $old = $trash . '/' . $e;
        if (exists($live) && is_file($live) && !is_link($live) && is_file($next)) {
            // A file is replaced in one atomic rename(): .htaccess and the 404 page are never missing.
            if (!@copy($live, $old)) {
                throw new DeployError('cannot keep a copy of ' . $e);
            }
            journal('replaced', $e);
            move($next, $live);
            continue;
        }
        if (exists($live)) {
            journal('out', $e);
            move($live, $old);
        }
        journal('in', $e);
        move($next, $live);
    }
    $removed = [];
    foreach ($remove as $e) {
        if (exists($docroot . '/' . $e)) {
            journal('out', $e);
            move($docroot . '/' . $e, $trash . '/' . $e);
            $removed[] = $e;
        }
    }
    $journal = [];
    $st['removed'] = $removed;
    $st['phase'] = 'clean';
    $st['timings']['swap_ms'] = round((microtime(true) - $t) * 1000, 1);
}

/**
 * Records a move of the swap before it is made: a request killed in the middle of the swap (no shutdown handler runs
 * then) leaves the journal behind, and the next call puts the previous site back (undo_swap()).
 */
function journal(string $what, string $e): void
{
    $GLOBALS['zd']['state']['journal'][] = [$what, $e];
    save_state();
}

/**
 * Puts the previous site back, in reverse order of the journal. A move that was recorded but not made is skipped, so
 * this works after a crash and can run again. Returns false if something could not be restored.
 */
function undo_swap(string $docroot, string $work): bool
{
    $ok = true;
    $journal = $GLOBALS['zd']['state']['journal'] ?? [];
    foreach (array_reverse(is_array($journal) ? $journal : []) as $entry) {
        [$what, $e] = is_array($entry) && count($entry) === 2 ? array_values($entry) : ['', ''];
        if (!is_string($e) || $e === '' || $e === '.' || $e === '..' || preg_match('#[/\\\\\x00]#', $e) === 1 || is_kept($e)) {
            $ok = false;
            continue;
        }
        $live = $docroot . '/' . $e;
        $old = $work . '/trash/' . $e;
        $next = $work . '/staging/' . $e;
        if ($what === 'in') {
            if (!exists($next)) {          // moved in: back to the staging folder
                $ok = exists($live) && @rename($live, $next) && $ok;
            }
        } elseif ($what === 'replaced') {
            if (!exists($next) && exists($old)) { // replaced: the copy of the previous file goes back (none: done)
                $ok = @rename($old, $live) && $ok;
            }
        } elseif ($what === 'out') {
            if (exists($old)) {            // moved out: back in place (unless the move never happened)
                $ok = !exists($live) && @rename($old, $live) && $ok;
            } elseif (!exists($live)) {
                $ok = false;
            }
        } else {
            $ok = false;
        }
    }
    $GLOBALS['zd']['state']['journal'] = [];
    return $ok;
}

function stale_deployments(string $docroot, string $own, float $deadline): bool
{
    foreach (scandir($docroot) ?: [] as $name) {
        if ($name === $own || preg_match('/^\.kasmin-deploy-[A-Za-z0-9]{32}$/', $name) !== 1) {
            continue;
        }
        $dir = $docroot . '/' . $name;
        if (!is_dir($dir) || is_link($dir)) {
            continue;
        }
        $cred = read_json($dir . '/credential.json');
        $expired = $cred ? (int) ($cred['expires'] ?? 0) < time() : filemtime($dir) < time() - 3600;
        if (!$expired) {
            continue; // another deployment that may still be running
        }
        $script = (string) ($cred['script'] ?? '');
        if (preg_match('/^[A-Za-z0-9]{48}\.php$/', $script) === 1 && is_file($docroot . '/' . $script)) {
            @unlink($docroot . '/' . $script);
        }
        if (!remove_tree($dir, $deadline)) {
            return false;
        }
    }
    return true;
}

function step_clean(string $docroot, string $work, float $deadline): bool
{
    $st = &$GLOBALS['zd']['state'];
    $t = microtime(true);
    @unlink($work . '/site.zip');
    $done = remove_tree($work . '/trash', $deadline)
        && remove_tree($work . '/staging', $deadline)
        && stale_deployments($docroot, WORK_DIR, $deadline);
    $st['timings']['clean_s'] = round(($st['timings']['clean_s'] ?? 0) + microtime(true) - $t, 3);
    if (!$done && microtime(true) < $deadline) {
        throw new DeployError('cannot delete the previous site in the trash (permissions?)');
    }
    return $done;
}

// ---------------------------------------------------------------------------------------------------------------
// Request

$lock = fopen($work . '/lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
    respond(409, ['ok' => false, 'error' => 'busy']);
}

$state = read_json($work . '/state.json');
$GLOBALS['zd']['state'] = &$state;
if (($state['phase'] ?? '') === 'swapping') {
    // The call that swapped the site died in the middle (killed: no shutdown handler ran). This call holds the lock, so
    // that one is not running any more. Put the previous site back – whatever the token: the caller lost it with the
    // answer, and restoring the previous site is all anybody can trigger here.
    $restored = undo_swap($docroot, $work);
    remove_deployment(!$restored);
    respond(500, ['ok' => false, 'error' => 'the previous call died during the swap', 'phase' => 'swapping',
        'site' => $restored ? 'previous' : 'broken']);
}

$credential = read_json($work . '/credential.json');
if (!$credential || preg_match('/^[0-9a-f]{64}$/', (string) ($credential['hash'] ?? '')) !== 1 || ($credential['script'] ?? '') !== $self) {
    respond(403, ['ok' => false, 'error' => 'no credential for this script']);
}
if ((int) ($credential['expires'] ?? 0) < time()) {
    remove_deployment();
    respond(410, ['ok' => false, 'error' => 'expired, deployment removed']);
}

$state = $state ?? ['phase' => 'new', 'token' => $credential['hash'], 'wrong' => 0, 'timings' => []];

$token = $_POST['token'] ?? '';
if (!is_string($token) || !hash_equals((string) $state['token'], hash('sha256', $token))) {
    $state['wrong']++;
    if ($state['wrong'] >= MAX_WRONG_TOKENS) {
        remove_deployment();
        respond(403, ['ok' => false, 'error' => 'wrong token, deployment removed']);
    }
    save_state();
    respond(403, ['ok' => false, 'error' => 'wrong token']);
}
// Single use: the token is replaced before any work is done.
$nextToken = bin2hex(random_bytes(32));
$state['token'] = hash('sha256', $nextToken);
save_state();

// A fatal error (e.g. the time limit) must not leave a half-swapped site or a usable script behind.
register_shutdown_function(function () use ($docroot, $work) {
    if ($GLOBALS['zd']['finished']) {
        return;
    }
    $restored = undo_swap($docroot, $work);
    remove_deployment(!$restored);
});

$action = $_POST['action'] ?? '';
$budget = 20.0;
if (function_exists('set_time_limit')) {
    @set_time_limit(120);
}
$limit = (int) ini_get('max_execution_time');
if ($limit > 0) {
    $budget = max(3.0, min($budget, $limit * 0.5));
}
$deadline = microtime(true) + $budget;

$report = function (array $extra = []) use (&$state, $nextToken) {
    return $extra + [
        'ok' => true,
        'phase' => $state['phase'],
        'next_token' => $nextToken,
        'progress' => [
            'entries' => $state['next'] ?? 0, 'of_entries' => $state['entries'] ?? null,
            'bytes' => $state['done_bytes'] ?? 0, 'of_bytes' => $state['bytes'] ?? null,
        ],
        'timings' => $state['timings'],
    ];
};

try {
    if ($action === 'probe') {
        if ($state['phase'] !== 'new') {
            throw new DeployError('probe only at the start');
        }
        $problems = [];
        if (!class_exists('ZipArchive')) {
            $problems[] = 'PHP extension zip (class ZipArchive) missing';
        }
        if (!is_writable($docroot) || !is_writable($work)) {
            $problems[] = 'document root not writable for PHP';
        }
        foreach (previous_top_level($docroot) as $e) {
            // Moving a folder needs write access to the folder itself (its ".." entry).
            if (is_dir($docroot . '/' . $e) && !is_link($docroot . '/' . $e) && !is_writable($docroot . '/' . $e)) {
                $problems[] = "not writable for PHP: $e";
            }
        }
        $need = (int) ($credential['zip_bytes'] ?? 0) + (int) ($credential['unpacked_bytes'] ?? 0);
        $free = @disk_free_space($docroot);
        if (is_float($free) && $free < $need + 50 * 1048576) {
            $problems[] = 'not enough disk space';
        }
        $info = ['php' => PHP_VERSION, 'max_execution_time' => $limit, 'budget_s' => $budget];
        if ($problems) {
            remove_deployment();
            respond(200, ['ok' => false, 'fallback' => true, 'problems' => $problems, 'server' => $info]);
        }
        $state['phase'] = 'probed';
        save_state();
        respond(200, $report(['server' => $info]));
    }

    if ($action === 'abort') {
        $siteChanged = in_array($state['phase'], ['clean'], true);
        remove_deployment();
        respond(200, ['ok' => true, 'aborted' => true, 'site' => $siteChanged ? 'new' : 'previous']);
    }

    if ($action !== 'step') {
        throw new DeployError('unknown action');
    }
    $zipFile = $work . '/site.zip';
    $first = true;
    while (microtime(true) < $deadline) {
        if ($state['phase'] === 'swap' && !$first) {
            break; // the swap starts a call of its own, far from any time limit
        }
        $first = false;
        switch ($state['phase']) {
            case 'probed':
                step_verify($zipFile, $work);
                break;
            case 'extract':
                step_extract($zipFile, $work, $deadline);
                break;
            case 'swap':
                step_swap($docroot, $work);
                break;
            case 'clean':
                if (step_clean($docroot, $work, $deadline)) {
                    $result = $report(['done' => true, 'phase' => 'done', 'next_token' => null, 'removed' => $state['removed']]);
                    remove_deployment();
                    respond(200, $result);
                }
                break;
            default:
                throw new DeployError('unexpected phase ' . $state['phase']);
        }
        save_state();
    }
    respond(200, $report(['done' => false]));
} catch (Throwable $e) {
    $site = 'previous';
    $restored = true;
    if ($state['phase'] === 'swapping') {
        $restored = undo_swap($docroot, $work);
        $site = $restored ? 'previous' : 'broken';
    } elseif ($state['phase'] === 'clean') {
        $site = 'new';
    }
    remove_deployment(!$restored);
    respond(500, ['ok' => false, 'error' => $e->getMessage(), 'phase' => $state['phase'], 'site' => $site]);
}
