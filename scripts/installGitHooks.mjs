// Включает хуки из `.githooks` для текущего клона. Git сам эту папку не видит:
// без `core.hooksPath` pre-commit просто не выполняется, и разработчик об этом
// никак не узнаёт. Запускается из `prepare` при каждой установке зависимостей.
// Молча выходит там, где хуки не нужны (сборка в CI из архива, окружение без git).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// В worktree `.git` — файл, а не папка; existsSync верно видит оба случая.
if (!existsSync(join(root, '.git'))) {
  process.exit(0);
}

try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], {
    cwd: root,
    stdio: 'ignore',
  });
} catch {
  console.warn(
    '[install-git-hooks] не удалось включить .githooks — версия не будет подниматься при коммите',
  );
}
