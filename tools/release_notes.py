#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Writes a firmware release's notes (.github/workflows/firmware.yml), in the
repository's checkout, to standard output:

  Summary   what the release is. A stable release (from main) takes the
            description of the pull request that brought it there; a
            preview, the message of the commit it was built from.
  Builds    the variants in it, from catalog.json.
  Changes   the commits since the release before it that changed the
            firmware (what the workflow builds for: not the apps, the site,
            tools/ or Markdown files), newest first, each linked to its
            commit. "Before it" is the previous release of the same channel,
            or the latest stable one; failing both (the first release), the
            commits a merge brought in.
  Catalog   catalog.json in an HTML comment, which MyCato reads.

Needs the whole history (actions/checkout with fetch-depth: 0) and GH_TOKEN.
"""

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.request

BLOCK = re.compile(r"<!--\s*cato-catalog\s*(.*?)-->", re.S)
WORKFLOW = pathlib.Path(__file__).resolve().parent.parent / ".github" / "workflows" / "firmware.yml"
# Not in the firmware either, though a change to them builds it again: the
# workflows, and the packages the site's functions need.
ALSO_NOT_FIRMWARE = [".github", "package.json", "package-lock.json"]
MAX_CHANGES = 100


def api(path):
    request = urllib.request.Request(
        f"https://api.github.com/{path}",
        headers={"Accept": "application/vnd.github+json",
                 "Authorization": f"Bearer {os.environ['GH_TOKEN']}",
                 "X-GitHub-Api-Version": "2022-11-28"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def firmware_paths():
    """
    What goes into the firmware, as git takes it: everything but what the
    workflow's paths-ignore lists. Read from there, as two lists went out of
    step: the iOS app was left out of the builds, but not out of the notes.
    """
    found = re.search(r'^ +paths-ignore:\n((?: +- "[^"]+"\n)+)', WORKFLOW.read_text(), re.M)
    if not found:
        sys.exit(f"{WORKFLOW}: no paths-ignore list to tell the firmware's files by")
    ignored = re.findall(r'"([^"]+)"', found.group(1))
    return [".", *(f":(exclude){path}" for path in ignored + ALSO_NOT_FIRMWARE)]


def common_base(commit, head):
    """
    Where head's history and a release's commit meet: the commit itself if
    head was built on it, or, for a preview after a stable release, the last
    preview commit that went into it (main's merge commit is not in
    preview's history). None if they share nothing, or it is unknown here.
    """
    result = subprocess.run(["git", "merge-base", commit, head], capture_output=True, text=True)
    return result.stdout.strip() or None


def without_trailers(message):
    """A commit message or PR description without its sign-off lines."""
    lines = [line for line in message.strip().splitlines()
             if not re.match(r"^(Co-Authored-By|Signed-off-by):", line, re.I)
             and "Generated with [Claude Code]" not in line]
    return "\n".join(lines).strip()


def unwrap(text):
    """
    A commit message's paragraphs as single lines: git wraps them at about
    72 characters, and GitHub shows every line break. List items and
    indented lines keep theirs.
    """
    out = []
    for line in text.splitlines():
        joinable = out and out[-1].strip() and line.strip() and \
            not re.match(r"^\s*([-*+]|\d+[.)])\s", line) and not line.startswith((" ", "\t"))
        if joinable:
            out[-1] = f"{out[-1].rstrip()} {line.strip()}"
        else:
            out.append(line)
    return "\n".join(out)


def demote(markdown):
    """Headings one level down, to sit under the notes' own."""
    return re.sub(r"^(#{1,5})(\s)", r"#\1\2", markdown, flags=re.M)


def previous_release(repo, tag, channel, head):
    """(name, commit) the changes are counted from, or None."""
    listed = []
    for release in api(f"repos/{repo}/releases?per_page=100"):
        match = BLOCK.search(release.get("body") or "")
        if release.get("draft") or not match:
            continue
        try:
            catalog = json.loads(match.group(1))
        except json.JSONDecodeError:
            continue
        commit = catalog.get("commit")
        if not commit or commit == head:
            continue
        listed.append((release, catalog, commit))
    listed.sort(key=lambda item: item[1].get("built", ""), reverse=True)

    # The previous of the same channel first (for a preview, the one this
    # replaces), then the latest stable release.
    same = [item for item in listed if item[0]["prerelease"] == (channel == "preview")]
    stable = [item for item in listed if not item[0]["prerelease"]]
    for release, catalog, commit in same + [item for item in stable if item not in same]:
        base = common_base(commit, head)
        if (release["tag_name"] != tag or channel == "preview") and base:
            name = ("preview " if release["prerelease"] else "") + catalog.get("version", "?")
            return name, base
    return None


def summary(repo, channel, head):
    if channel == "stable":
        try:
            pulls = api(f"repos/{repo}/commits/{head}/pulls")
        except Exception as err:  # noqa: BLE001 - the notes do without
            print(f"No pull request found for {head}: {err}", file=sys.stderr)
            pulls = []
        merged = [pull for pull in pulls if pull.get("merged_at")]
        if merged:
            pull = merged[0]
            body = demote(without_trailers(pull.get("body") or ""))
            link = f"[#{pull['number']}]({pull['html_url']})"
            return f"**{pull['title']}** ({link})\n\n{body}".strip()
    message = git("log", "-1", "--format=%B", head)
    subject, _, body = message.partition("\n")
    return f"**{subject.strip()}**\n\n{demote(unwrap(without_trailers(body)))}".strip()


def changes(repo, base, head):
    if base:
        span = f"{base}..{head}"
    elif len(git("rev-list", "--parents", "-n", "1", head).split()) > 2:
        span = f"{head}^1..{head}"  # what the merge brought in
    else:
        span = f"{head}~10..{head}"
    out = git("log", "--no-merges", f"--max-count={MAX_CHANGES + 1}",
              "--format=%H%x09%as%x09%s", span, "--", *firmware_paths())
    entries = []
    for line in out.splitlines():
        commit, date, subject = line.split("\t", 2)
        entries.append(f"- {subject} ([`{commit[:7]}`](https://github.com/{repo}/commit/{commit}), {date})")
    more = len(entries) > MAX_CHANGES
    return entries[:MAX_CHANGES], more


def how_to_install(channel):
    """
    Has to stay true as the release grows old: MyCato offers only the newest
    ones (catalog.yml, --keep), and lists the others.
    """
    if channel == "stable":
        where = (". If it isn't the latest version, choose it there under **Select different version**; "
                 "MyCato keeps only the newest ones")
    else:
        where = ", then **Select different version**, and tick **Show preview builds**"
    return (f"To install it, press **Upgrade** on MyCato's General tab{where}. Or plug the Cato into a "
            "computer, double-tap its white button, and copy the build's `.uf2` file onto the drive that appears.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--catalog", required=True)
    parser.add_argument("--tag", required=True)
    args = parser.parse_args()

    with open(args.catalog) as f:
        catalog = json.load(f)
    channel, head, version = catalog["channel"], catalog["commit"], catalog["version"]

    if channel == "stable":
        intro = f"Firmware {version}, built from {head} and signed with the project key."
    else:
        intro = (f"Preview firmware {version}, built from the preview branch at {head} and signed "
                 "with the project key. Replaced on every push to preview.")

    previous = previous_release(args.repo, args.tag, channel, head)
    entries, more = changes(args.repo, previous[1] if previous else None, head)

    print(intro)
    print()
    print("## Summary")
    print()
    print(summary(args.repo, channel, head))
    print()
    print("## Builds")
    print()
    for variant in catalog["variants"]:
        print(f"- **{variant['title']}** (`{variant['id']}`): {variant['description']} "
              f"`{variant['dfu']}` over Bluetooth, `{variant['usb']}` over USB.")
    print()
    print(how_to_install(channel))
    print()
    print(f"## Changes since {previous[0]}" if previous else "## Changes")
    print()
    if entries:
        print("\n".join(entries))
        if more:
            print(f"- … and earlier ones: see the [history](https://github.com/{args.repo}/commits/{head})")
    else:
        print("No firmware changes: the same firmware, built again.")
    print()
    print("<!-- cato-catalog")
    print(json.dumps(catalog, indent=2))
    print("-->")


if __name__ == "__main__":
    main()
