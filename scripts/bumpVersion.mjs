// Поднимает patch-версию модуля (0.5.0 -> 0.5.1) синхронно в module.json и
// package.json и добавляет оба файла в индекс. Вызывается из .githooks/pre-commit.
//
// Источник истины — module.json: по его версии каталог VTTG сравнивает модуль
// с установленным, а релиз сверяет тег (см. .github/workflows/release.yml).
//
// Если версия в коммите уже изменена руками (подняли minor или major), скрипт
// её не трогает: иначе 0.6.0 тут же превратилось бы в 0.6.1.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Файлы, версия в которых держится одинаковой; первый — источник истины */
const VERSION_FILES = ['module.json', 'package.json'];

/** Поле версии в JSON: правится на месте, чтобы не трогать форматирование */
const VERSION_REGEX = /("version"\s*:\s*")(\d+)\.(\d+)\.(\d+)(")/;

/**
 * Запускает git и возвращает вывод.
 *
 * @param {string[]} args - аргументы git
 * @returns {string | null} вывод или null, если git завершился с ошибкой
 */
function runGit(args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

/**
 * Достаёт версию из текста JSON.
 *
 * @param {string | null} text - содержимое файла
 * @returns {string | null} версия или null, если поля нет
 */
function readVersion(text) {
  const match = text?.match(VERSION_REGEX);

  return match ? `${match[2]}.${match[3]}.${match[4]}` : null;
}

const [sourceFile] = VERSION_FILES;
const committedVersion = readVersion(runGit(['show', `HEAD:${sourceFile}`]));
const stagedVersion = readVersion(runGit(['show', `:${sourceFile}`]));

if (!committedVersion) {
  // Первый коммит или файла в HEAD нет — поднимать не от чего.
  process.exit(0);
}

if (stagedVersion && stagedVersion !== committedVersion) {
  console.log(
    `[bump-version] версия уже изменена в коммите (${committedVersion} -> ${stagedVersion}), не трогаю`,
  );
  process.exit(0);
}

const [major, minor, patch] = committedVersion.split('.').map(Number);
const next = `${major}.${minor}.${patch + 1}`;
const changed = [];

for (const file of VERSION_FILES) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');

  if (!VERSION_REGEX.test(text)) {
    console.error(`[bump-version] нет поля version в ${file}`);
    process.exit(1);
  }

  const updated = text.replace(VERSION_REGEX, `$1${next}$5`);

  if (updated !== text) {
    writeFileSync(path, updated);
    changed.push(file);
  }
}

if (changed.length > 0) {
  execFileSync('git', ['add', ...changed], { cwd: root, stdio: 'ignore' });
}

console.log(`[bump-version] версия ${committedVersion} -> ${next}`);
