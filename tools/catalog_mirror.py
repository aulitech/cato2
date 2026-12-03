#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Mirrors the firmware catalog, the repository's GitHub releases, into a folder
that becomes the "firmware" branch (.github/workflows/catalog.yml).

A release is in the catalog if its notes hold a "cato-catalog" block: the
catalog.json the firmware workflow wrote, in an HTML comment. The folder gets:

  catalog/index.json                 the releases mirrored, newest first, each
                                     with its catalog block and its folder
  catalog/<tag>/<commit>/...         each one's catalog.json and build files
  firmware.json, cato.zip,           the newest stable release's standard
  usb-upgrade.uf2                    build, where MyCato before the catalog
                                     looks for "the latest firmware"

Every prerelease is kept, and the newest --keep stable releases; older ones
stay on GitHub, listed in MyCato with a link to download them there. Files
already on the branch are taken from it rather than downloaded again.

Public repository only: release files are fetched without a token.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request

BLOCK = re.compile(r"<!--\s*cato-catalog\s*(.*?)-->", re.S)


def api(path, token):
    request = urllib.request.Request(
        f"https://api.github.com/{path}",
        headers={"Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}",
                 "X-GitHub-Api-Version": "2022-11-28"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


# The preview release, replaced on every push to preview. GitHub's list of
# releases has been seen to leave out a release just made for a while (it
# could be fetched by its tag all the same), so it is asked for by name too.
PREVIEW_TAG = "firmware-preview"


def releases(repo, token):
    found, page = [], 1
    while True:
        batch = api(f"repos/{repo}/releases?per_page=100&page={page}", token)
        found += batch
        if len(batch) < 100:
            break
        page += 1
    if not any(release.get("tag_name") == PREVIEW_TAG for release in found):
        try:
            found.append(api(f"repos/{repo}/releases/tags/{PREVIEW_TAG}", token))
        except urllib.error.HTTPError as err:
            if err.code != 404:  # 404: there is no preview release
                raise
    return found


def catalog_of(release):
    """The release's catalog block, or None if it has none (or a broken one)."""
    match = BLOCK.search(release.get("body") or "")
    if not match:
        return None
    try:
        catalog = json.loads(match.group(1))
    except json.JSONDecodeError:
        print(f"{release['tag_name']}: catalog block is not JSON, left out", file=sys.stderr)
        return None
    if catalog.get("schema") != 1 or not catalog.get("variants") or not catalog.get("commit"):
        print(f"{release['tag_name']}: catalog block incomplete, left out", file=sys.stderr)
        return None
    return catalog


def fetch(url, dest, size):
    with urllib.request.urlopen(url, timeout=300) as response, open(dest, "wb") as out:
        shutil.copyfileobj(response, out)
    if os.path.getsize(dest) != size:
        raise RuntimeError(f"{url}: got {os.path.getsize(dest)} bytes, expected {size}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--keep", type=int, default=8, help="stable releases to mirror")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    token = os.environ["GH_TOKEN"]

    # What the branch has now, to reuse its files.
    previous = tempfile.mkdtemp()
    had_branch = subprocess.run(
        ["git", "clone", "-q", "--depth", "1", "-b", "firmware",
         f"https://github.com/{args.repo}", previous], check=False).returncode == 0

    listed = []
    for release in releases(args.repo, token):
        catalog = None if release.get("draft") else catalog_of(release)
        if catalog:
            listed.append((release, catalog))
    listed.sort(key=lambda item: item[0].get("published_at") or "", reverse=True)
    stable = [item for item in listed if not item[0]["prerelease"]]
    kept = [item for item in listed if item[0]["prerelease"]] + stable[:args.keep]
    kept.sort(key=lambda item: item[0].get("published_at") or "", reverse=True)

    os.makedirs(os.path.join(args.out, "catalog"))
    index = []
    for release, catalog in kept:
        tag = release["tag_name"]
        folder = f"catalog/{tag}/{catalog['commit'][:7]}"
        os.makedirs(os.path.join(args.out, folder))
        assets = {asset["name"]: asset for asset in release["assets"]}
        complete = True

        for variant in catalog["variants"]:
            for name in (variant["dfu"], variant["usb"]):
                asset = assets.get(name)
                dest = os.path.join(args.out, folder, name)
                if asset is None:
                    print(f"{tag}: {name} is not among its files", file=sys.stderr)
                    complete = False
                    continue
                old = os.path.join(previous, folder, name)
                if had_branch and os.path.isfile(old) and os.path.getsize(old) == asset["size"]:
                    shutil.copyfile(old, dest)
                else:
                    fetch(asset["browser_download_url"], dest, asset["size"])
        with open(os.path.join(args.out, folder, "catalog.json"), "w") as out:
            json.dump(catalog, out, indent=2)

        index.append({
            "tag": tag,
            "name": release.get("name") or tag,
            "prerelease": release["prerelease"],
            "published": release.get("published_at"),
            "url": release["html_url"],
            # The notes as written, for MyCato when the GitHub API is out of reach.
            "notes": BLOCK.sub("", release.get("body") or "").strip(),
            "path": folder,
            "complete": complete,
            "catalog": catalog,
        })
        print(f"mirrored {tag} ({catalog['version']}, {len(catalog['variants'])} builds)")

    with open(os.path.join(args.out, "catalog", "index.json"), "w") as out:
        json.dump(index, out, indent=2)

    # "The latest firmware" of MyCato before the catalog: the newest stable
    # release's standard build. Until there is one, what the branch had.
    if stable:
        release, catalog = stable[0]
        entry = next(item for item in index if item["tag"] == release["tag_name"])
        variant = next((v for v in catalog["variants"] if v["id"] == "standard"),
                       catalog["variants"][0])
        shutil.copyfile(os.path.join(args.out, entry["path"], variant["dfu"]),
                        os.path.join(args.out, "cato.zip"))
        shutil.copyfile(os.path.join(args.out, entry["path"], variant["usb"]),
                        os.path.join(args.out, "usb-upgrade.uf2"))
        with open(os.path.join(args.out, "firmware.json"), "w") as out:
            json.dump({
                "version": catalog["version"],
                "commit": catalog["commit"],
                "built": catalog["built"],
                "dfu": "cato.zip",
                "usb": "usb-upgrade.uf2",
                "release": release["tag_name"],
                "variant": variant["id"],
                "usbAsset": variant["usb"],
            }, out, indent=2)
    elif had_branch:
        for name in ("firmware.json", "cato.zip", "usb-upgrade.uf2"):
            if os.path.isfile(os.path.join(previous, name)):
                shutil.copyfile(os.path.join(previous, name), os.path.join(args.out, name))

    shutil.rmtree(previous, ignore_errors=True)


if __name__ == "__main__":
    main()
