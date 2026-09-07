---
description: "Use when the user says pull from remote, sync from remote, update from public Rowboat, or synchronize the private fork. Fetches upstream/main, rebases private commits, and updates origin/main."
name: "Private Fork Remote Sync"
---
# Private Fork Remote Sync

For requests to pull or sync from remote, treat `upstream` (`rowboatlabs/rowboat`) as the public source and `origin` as the user's private fork.

1. Run `git status --short --branch` and stop if tracked worktree changes are present.
2. Run `git fetch upstream --prune`.
3. Run `git rebase upstream/main`.
4. If the rebase conflicts or an untracked file would be overwritten, do not discard or stash files automatically. Report the failure, affected files, and the active rebase state. Leave the rebase paused for the user unless they ask for help resolving it.
5. When the rebase succeeds, run `git push --force-with-lease origin main`.
6. Verify with `git fetch origin --prune`, `git status --short --branch`, and `git rev-list --left-right --count origin/main...upstream/main`.

The successful final state is `origin/main` ahead of `upstream/main` by the user's private commits and zero commits behind it. Never change the `main` tracking remote away from `origin`.