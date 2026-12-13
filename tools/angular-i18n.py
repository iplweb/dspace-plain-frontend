#!/usr/bin/env python3
"""Copies dspace-angular's translations for the keys this frontend uses into
plugins/common/angular-messages.mjs, so labels match the Angular UI 1:1.

usage: tools/angular-i18n.py <dspace-angular>/src/assets/i18n [lang ...]
       [--overrides <dir>]

--overrides <dir>: apply <lang>.overrides.json5 files from <dir> on top of
the upstream translations (e.g. dspace-iplweb's images/frontend/i18n, ~640
Polish and ~60 English fixes), the same way dspace-iplweb's merge-i18n.js
does it at build time. Keys the overrides add that are not dotted keys
but texts ("Journal or book", "The page the work ends on.") are kept too:
dspace-angular translates submission form labels and hints with the text
itself as the key (plugins/submission/form-texts.mjs).
"""
import argparse
import json
import pathlib
import re
import sys

PREFIXES = [
    'item.page.', 'item.version.', 'item.preview.', 'person.page.', 'orgunit.page.', 'project.page.',
    'journal.page.', 'journalissue.page.', 'journalvolume.page.', 'publication.page.',
    'search.filters.', 'search.results.', 'search.sidebar.', 'search.form.', 'search.view-switch.',
    'search.search-form.', 'search.title', 'search.breadcrumbs', 'sorting.', 'pagination.',
    'browse.', 'community.', 'collection.', 'communityList.', 'community-list.', 'home.', 'footer.',
    'info.', 'feedback.', 'statistics.', 'bitstream-request-a-copy.', '404.', '403.', '500.', 'error.',
    'menu.section.browse', 'menu.section.statistics', 'menu.section.communities_and_collections',
    'nav.', 'system-wide-alert-banner.', 'cookies.consent.', 'accessibility.', 'repository.title',
    'item.listelement.', 'listable-notification-object.', 'relationships.', 'subscriptions.',
    'search.facet', 'facet.', 'access-status.', 'lookup.by.id.', 'object-not-found', 'item.alerts.',
    'item.withdrawn', 'item.page.withdrawn', 'collection.page.', 'community.page.', 'comcol-role.',
    'loading.', 'dso.', 'mydspace.', 'skip-to-content', 'root.skip-to-content', 'header.', 'navbar.',
    'language.', 'filter-search.', 'item.search.', 'item.badge.', 'item.status.', 'search.results.view-result',
    'context-menu.', 'item.truncatable-part.', 'listelement.', 'search.filters.applied.', 'Item', 'Person',
    'OrgUnit', 'Project', 'Journal', 'JournalVolume', 'JournalIssue', 'Publication', 'DataPackage', 'DataFile',
    'none.listelement.', 'item-type.', 'resource-type.', 'notify-info.', 'coar-notify-support',
    'cris-layout', 'thumbnail.', 'media-viewer.', 'endorsement', 'iiif.', 'iiifviewer.', 'feed.', 'rss.', 'opensearch.',
    'end-user-agreement.', 'privacy.', 'accessibility-settings.', 'curation.', 'register-page.', 'forgot-',
    'login.', 'logout.', 'auth.', 'grant-deny-request-copy.', 'request-copy.', 'deny-request-copy.',
    'grant-request-copy.', 'request.', 'withdrawn', 'admin.access-control', 'menu.header.',
    'vocabulary-treeview.', 'menu.section.',
    # search results CSV export (plugins/search/export-csv.mjs)
    'metadata-export-search.',
    # logged-in foundation: profile, confirmations, forms, impersonation
    'profile.', 'confirmation-modal.', 'form.', 'admin.access-control.epeople.actions.', 'dso-selector.',
    # researcher profile and ORCID (plugins/account/researcher.mjs, plugins/edit-item/orcid.mjs)
    'researcher.profile.', 'researcherprofile.', 'person.orcid.', 'item.orcid.',
    # dspace-angular's /error page (failed ORCID login: plugins/auth/external.mjs)
    'error-page.',
    # registration of ORCID users without an account (plugins/auth/registration.mjs)
    'external-login', 'review-account-info.', 'on-label', 'off-label',
    # dspace-iplweb's own keys (only present with --overrides): CMS texts, HTML editor, HTTP 429 notice
    'iplweb.', 'rate-limit.',
    # Dataset item page: title prefix, extended file section (plugins/entities, plugins/item)
    'dataset.', 'file.section.', 'file-download-link.',
]


# a dotted translation key ("item.page.title"), as opposed to a form text used as its own key
DOTTED_KEY = re.compile(r'[A-Za-z0-9_-]+(\.[^\s.]+)+')


def parse(path):
    """Reads "key": "value" lines of a json5 file (dspace-angular keeps one per line)."""
    out = {}
    text = path.read_text(encoding='utf-8')
    for m in re.finditer(r'^\s*"((?:[^"\\]|\\.)+)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$', text, re.M):
        # keys decoded too: a form text with a line break is "…\\n…" in the file
        key, value = json.loads(f'"{m.group(1)}"'), json.loads(f'"{m.group(2)}"')
        out[key] = re.sub(r'\{\{\s*(\w+)\s*\}\}', r'{\1}', value)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('root', type=pathlib.Path, help='dspace-angular src/assets/i18n')
    parser.add_argument('langs', nargs='*', default=['en', 'pl'])
    parser.add_argument('--overrides', type=pathlib.Path, help='directory with <lang>.overrides.json5')
    args = parser.parse_args()
    result = {}
    for lang in args.langs:
        all_ = parse(args.root / f'{lang}.json5')
        form_texts = set()
        if args.overrides:
            file = args.overrides / f'{lang}.overrides.json5'
            if file.exists():
                overrides = parse(file)
                unknown = sorted(k for k in overrides if k not in all_)
                form_texts = {k for k in unknown if not DOTTED_KEY.fullmatch(k)}
                all_.update(overrides)
                print(f'{file}: {len(overrides)} overrides'
                      + (f', {len(unknown)} new keys: {", ".join(unknown)}' if unknown else ''), file=sys.stderr)
        result[lang] = {k: v for k, v in sorted(all_.items())
                        if any(k.startswith(p) for p in PREFIXES) or k.endswith('.listelement.badge')
                        or k in form_texts}
    target = pathlib.Path(__file__).resolve().parent.parent / 'plugins' / 'common' / 'angular-messages.mjs'
    body = json.dumps(result, ensure_ascii=False, indent=0, sort_keys=True)
    target.write_text(
        '// Generated by tools/angular-i18n.py from dspace-angular\'s translations\n'
        '// (BSD-3-Clause, DSpace / LYRASIS). Do not edit; regenerate instead.\n\n'
        f'export default {body};\n', encoding='utf-8')
    print(target, {lang: len(v) for lang, v in result.items()})


main()
