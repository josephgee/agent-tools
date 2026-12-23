#!/usr/bin/env bash
#
# install-claude.sh — link skills from this repo into Claude Code's skills dir.
#
# Skills are plain directories; installing one means symlinking it to where the
# harness looks. This helper does that for Claude Code (~/.claude/skills by
# default). It links one skill at a time — so the target can already hold skills
# from elsewhere — and it pulls along each skill's soft dependencies, declared in
# that skill's own SKILL.md frontmatter (metadata.soft-deps), so an interdependent
# skill (e.g. design-review, which consults design-principles) isn't installed
# half-wired.
#
# It never clobbers: an existing real directory, or a symlink pointing somewhere
# else, is reported and skipped. Re-running is safe (idempotent).
#
# The flow hook (docs/flow-report/flow-hook) is part of what this repo provides: it logs
# each Claude Code session so docs/flow-report can show where a feature's time went. It
# goes into ~/.claude/settings.json, merging and never clobbering. It needs git and node 18
# or later that runs from PATH; without them it is skipped with the reason. Without the
# claude CLI it installs, with a note that flow-report will leave prompts unjudged.
#
# What gets installed: with no selection, everything — every non-legacy skill and the
# hooks. Otherwise the union of what's selected: --skills (every non-legacy skill),
# --hooks (the flow hook), and skills by name.
#
# --personal-md is a separate concern: it wires up personal/working-with-joe.md, a
# personal (not repo-specific) set of instructions meant to apply wherever
# Claude Code runs, not just in this repo. Rather than symlinking over the
# user's global CLAUDE.md, it appends an "@<path>" import line pointing at
# personal/working-with-joe.md — same mechanism this repo's own CLAUDE.md uses for
# AGENTS.md — so it composes with whatever the user already has there. The
# append is idempotent: it checks for the line first. Given alone (no skill
# names), it skips the "no names -> install everything" default and only
# does the CLAUDE.md wiring.
#
# A skill marked `legacy: "true"` in its frontmatter metadata is left out of the
# link-everything default (and --list) but still links when named explicitly.
#
# Usage:
#   ./install-claude.sh                        # everything: all non-legacy skills and the hooks
#   ./install-claude.sh --skills               # all non-legacy skills, no hooks
#   ./install-claude.sh --hooks                # the hooks only
#   ./install-claude.sh slice-tdd design-review  # link those (+ their soft-deps), no hooks
#   ./install-claude.sh --hooks slice-tdd      # link those, and install the hooks
#   ./install-claude.sh --list                 # list available skills, then exit
#   ./install-claude.sh --dry-run slice-tdd    # show what would happen, change nothing
#   ./install-claude.sh --no-deps design-review   # link only what's named, skip soft-deps
#   ./install-claude.sh --target DIR ...       # link into DIR instead of ~/.claude/skills
#   ./install-claude.sh --personal-md          # import personal/working-with-joe.md into
#                                               # the global CLAUDE.md, nothing else
#
# The target can also be set with CLAUDE_SKILLS_DIR. A relative --target/env value
# is resolved against the current directory (handy for project-scoped .claude/skills).
# The global CLAUDE.md path for --personal-md can be set with CLAUDE_GLOBAL_MD
# (default ~/.claude/CLAUDE.md).

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
skills_dir="$repo_root/skills"
personal_md="$repo_root/personal/working-with-joe.md"
flow_hook="$repo_root/docs/flow-report/flow-hook"
target="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
global_md="${CLAUDE_GLOBAL_MD:-$HOME/.claude/CLAUDE.md}"
dry_run=0
with_deps=1
personal_md_requested=0
install_hook=0
all_skills=0
requested=()

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Print the leading comment block (minus the shebang), stripping the "# " prefix, so
# --help tracks the header automatically instead of hard-coded line numbers.
usage() { awk 'NR==1{next} /^#/{sub(/^# ?/,""); print; next} {exit}' "${BASH_SOURCE[0]}"; }

# Value of a metadata key in a skill's SKILL.md frontmatter (quotes stripped), or nothing.
frontmatter_value() {
  local f="$skills_dir/$1/SKILL.md"
  [ -f "$f" ] || return 0
  awk -v key="$2" '
    NR==1 && $0=="---" { infm=1; next }
    infm && $0=="---" { exit }
    infm && $0 ~ "^[[:space:]]*" key ":[[:space:]]*" {
      sub("^[[:space:]]*" key ":[[:space:]]*", ""); gsub(/"/, ""); print; exit
    }
  ' "$f"
}

# Space-separated soft-deps declared in a skill's SKILL.md frontmatter, or nothing.
soft_deps() { frontmatter_value "$1" soft-deps; }

list_skills() {
  local d name
  for d in "$skills_dir"/*/; do
    name="$(basename "$d")"
    [ -f "$d/SKILL.md" ] || continue
    [ "$(frontmatter_value "$name" legacy)" = "true" ] && continue
    printf '%s\n' "$name"
  done
}

# Append an "@<path>" import for personal/working-with-joe.md to the global CLAUDE.md,
# unless it's already there. Never overwrites the file — only ever appends one line.
link_personal_md() {
  [ -f "$personal_md" ] || die "no personal/working-with-joe.md at $personal_md"
  local import_line="@$personal_md"

  if [ -f "$global_md" ] && grep -qxF "$import_line" "$global_md"; then
    printf '  ok    working-with-joe.md — already imported in %s\n' "$global_md"
    return 0
  fi

  if [ "$dry_run" -eq 1 ]; then
    printf '  would append "%s" to %s\n' "$import_line" "$global_md"
    return 0
  fi

  mkdir -p "$(dirname "$global_md")"
  # Blank-line separator before the import, but only if the file already has content.
  { [ -s "$global_md" ] 2>/dev/null && printf '\n'; printf '%s\n' "$import_line"; } >> "$global_md"
  printf '  linked working-with-joe.md -> %s\n' "$global_md"
}

install_flow_hook() {
  if [ "$dry_run" -eq 1 ]; then
    printf '  would install the flow hook (%s install)\n' "$flow_hook"
    return 0
  fi
  local problem
  problem="$(flow_hook_problem)"
  if [ -n "$problem" ]; then
    printf '  skip  flow hook — %s\n' "$problem"
    return 0
  fi
  printf '  '
  "$flow_hook" install 2>&1 || printf '  skip  flow hook — not installed (above); fix it, then run --hooks\n'
  command -v claude >/dev/null 2>&1 ||
    printf '  note  claude CLI not found on PATH — flow-report will leave interventions and cycles unjudged\n'
}

# Why the flow hook can't run here, or nothing. The hook and the report run on whichever
# node is first on PATH, so a node that fails to start (a version-manager shim with no
# version set, say) is caught here, with its own error, rather than on every hook event.
flow_hook_problem() {
  command -v git >/dev/null 2>&1 || { echo 'git not found on PATH'; return; }
  command -v node >/dev/null 2>&1 || { echo 'node not found on PATH'; return; }
  local out rc=0
  out="$(node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 18 ? 3 : 0)' 2>&1)" || rc=$?
  if [ "$rc" -eq 3 ]; then echo "node $(node --version 2>/dev/null) is older than 18"
  elif [ "$rc" -ne 0 ]; then echo "node on PATH ($(command -v node)) does not run: $(printf '%s' "$out" | head -n 1)"
  fi
}

# Each requested extra, after the given separator.
run_extras() {
  if [ "$install_hook" -eq 1 ]; then printf '%s' "$1"; install_flow_hook; fi
  if [ "$personal_md_requested" -eq 1 ]; then printf '%s' "$1"; link_personal_md; fi
}

# --- parse args ---
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help)    usage; exit 0 ;;
    --list)       list_skills; exit 0 ;;
    --dry-run)    dry_run=1 ;;
    --no-deps)    with_deps=0 ;;
    --personal-md) personal_md_requested=1 ;;
    --skills)     all_skills=1 ;;
    --hooks)      install_hook=1 ;;
    --target)     shift; [ $# -gt 0 ] || die "--target needs a directory"; target="$1" ;;
    --target=*)   target="${1#--target=}" ;;
    -*)           die "unknown option: $1" ;;
    *)            requested+=("$1") ;;
  esac
  shift
done

# Nothing selected → everything. --personal-md counts as a selection, so given alone it
# only wires up the CLAUDE.md import.
if [ "${#requested[@]}" -eq 0 ] && [ "$all_skills" -eq 0 ] && [ "$install_hook" -eq 0 ] && [ "$personal_md_requested" -eq 0 ]; then
  all_skills=1 install_hook=1
fi

if [ "$all_skills" -eq 1 ]; then
  [ -d "$skills_dir" ] || die "no skills/ directory at $skills_dir"
  while IFS= read -r s; do requested+=("$s"); done < <(list_skills)
  [ "${#requested[@]}" -gt 0 ] || die "no skills found under $skills_dir"
fi

# No skills selected: only the extras.
if [ "${#requested[@]}" -eq 0 ]; then
  run_extras ''
  exit 0
fi

# Resolve the full set (requested + transitive soft-deps), preserving discovery order.
# Dedup via a space-delimited string set rather than an associative array, so this runs on
# bash 3.2 (macOS's system bash) as well as 4+.
seen=" "
resolved=()
queue=("${requested[@]}")
while [ "${#queue[@]}" -gt 0 ]; do
  name="${queue[0]}"; queue=("${queue[@]:1}")
  case "$seen" in *" $name "*) continue ;; esac
  [ -d "$skills_dir/$name" ] || die "no such skill: $name (try --list)"
  seen="$seen$name "
  resolved+=("$name")
  if [ "$with_deps" -eq 1 ]; then
    for dep in $(soft_deps "$name"); do queue+=("$dep"); done
  fi
done

# --- link ---
if [ "$dry_run" -eq 0 ]; then
  mkdir -p "$target"
fi
# Absolute target so the summary and env/relative --target read cleanly.
target="$(cd "$target" 2>/dev/null && pwd || printf '%s' "$target")"

linked=0 already=0 conflict=0
for name in "${resolved[@]}"; do
  src="$skills_dir/$name"
  dest="$target/$name"
  added=""
  # Mark deps that weren't explicitly requested, so the summary is honest.
  case " ${requested[*]} " in *" $name "*) : ;; *) added=" (soft-dep)";; esac

  # Canonicalize both sides so an already-correct link is recognized regardless of how
  # either path is spelled (symlinked repo path, relative --target, ./ vs realpath). This
  # is what keeps re-runs idempotent rather than flagging a spurious conflict.
  src_real="$(cd "$src" && pwd -P)"
  if [ -L "$dest" ]; then
    dest_real="$(cd "$dest" 2>/dev/null && pwd -P || true)"
    if [ "$dest_real" = "$src_real" ]; then
      printf '  ok    %s%s — already linked\n' "$name" "$added"; already=$((already+1)); continue
    fi
    printf '  skip  %s%s — symlink points elsewhere (%s)\n' "$name" "$added" "$(readlink "$dest")"
    conflict=$((conflict+1)); continue
  elif [ -e "$dest" ]; then
    printf '  skip  %s%s — a real path already exists there\n' "$name" "$added"
    conflict=$((conflict+1)); continue
  fi

  if [ "$dry_run" -eq 1 ]; then
    printf '  would %s%s -> %s\n' "$name" "$added" "$src"
  else
    ln -s "$src" "$dest"
    printf '  link  %s%s -> %s\n' "$name" "$added" "$src"
  fi
  linked=$((linked+1))
done

printf '\n%s into %s\n' \
  "$([ "$dry_run" -eq 1 ] && echo 'Dry run' || echo 'Done')" "$target"
printf 'linked: %d   already: %d   skipped(conflict): %d\n' "$linked" "$already" "$conflict"
[ "$conflict" -gt 0 ] && printf 'Resolve conflicts by hand — nothing existing was overwritten.\n'

run_extras $'\n'

exit 0
