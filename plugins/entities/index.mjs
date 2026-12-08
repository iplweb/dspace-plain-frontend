// Entity item pages (Publication, Dataset, Person, OrgUnit, Project, Journal,
// JournalVolume, JournalIssue): the same fields, order and labels as the
// item page templates of dspace-angular 10.1. Uses the registry of the item
// plugin (app.entityType), so it must be listed after plugins/item. Another
// plugin can change a type later, e.g. app.entityType('Person', { side: [...] }).
//
// "tabs" is the related-items search under the page (Angular's
// tabbed-related-entities-search); plugins/search renders it.

import { meta } from '../../src/core/api.mjs';
import { DEFAULT_TYPE, PLACES } from '../item/index.mjs';

const f = (label, fields, extra = {}) => ({ label, fields, ...extra });
const rel = (label, relation) => ({ kind: 'related', label, relation });
const thumb = { kind: 'thumbnail' };

/** The sections of the untyped page with these labels (or kinds), in the order given. */
const untyped = (...keys) => keys.map((k) => {
  const found = [...DEFAULT_TYPE.side, ...DEFAULT_TYPE.main].find((s) => s.label === k || (!s.label && s.kind === k));
  if (!found) {
    throw new Error(`no untyped item page section ${k}`);
  }
  return found;
});

const personName = (item) => [meta(item, 'person.familyName'), meta(item, 'person.givenName')].filter(Boolean).join(', ')
  || meta(item, 'dc.title') || item.name;

export default {
  name: 'entities',
  setup(app) {
    if (!app.entityType) {
      throw new Error('plugins/entities needs plugins/item to be loaded first');
    }

    app.entityType('Publication', {
      main: [
        rel('ng:item.page.projects', 'isProjectOfPublication'),
        rel('ng:item.page.org-units', 'isOrgUnitOfPublication'),
        rel('ng:item.page.journal-issue', 'isJournalIssueOfPublication'),
        // the untyped page, but "Related places" after the licence (Angular's publication template)
        ...DEFAULT_TYPE.main.filter((s) => s !== PLACES && s.kind !== 'full-link'),
        PLACES,
        { kind: 'full-link' },
      ],
    });

    // Angular's dataset.component.html: no file list in the left column, the
    // paginated "Bitstreams" table under both columns instead; no review and
    // licence fields. Angular has no translation for "dataset.page.description"
    // and shows the key itself, so does plain.
    app.entityType('Dataset', {
      side: [...untyped('thumbnail', 'date'), { kind: 'authors', relation: 'isAuthorOfDataset' }],
      main: [
        rel('ng:item.page.projects', 'isProjectOfDataset'),
        rel('ng:item.page.org-units', 'isOrgUnitOfDataset'),
        rel('ng:item.page.publications', 'isPublicationOfDataset'),
        ...untyped('ng:item.page.abstract'),
        f('dataset.page.description', ['dc.description'], { long: true }),
        ...untyped('ng:item.page.subject', 'ng:item.page.citation', 'ng:item.page.uri', 'collections',
          'ng:item.page.endorsement', 'ng:item.page.supplemented', 'ng:item.page.referenced'),
        PLACES,
        { kind: 'full-link' },
      ],
      bottom: [{ kind: 'extended-files' }],
    });

    app.entityType('Person', {
      title: personName,
      side: [thumb, f('ng:person.page.email', ['person.email']), f('ng:person.page.birthdate', ['person.birthDate'])],
      main: [
        rel('ng:item.page.projects', 'isProjectOfPerson'),
        rel('ng:item.page.org-units', 'isOrgUnitOfPerson'),
        f('ng:person.page.jobtitle', ['person.jobTitle']),
        f('ng:person.page.lastname', ['person.familyName']),
        f('ng:person.page.firstname', ['person.givenName']),
        f('ng:person.page.name', ['dc.title']),
        { kind: 'orcid' },
        { kind: 'full-link' },
      ],
      tabs: [{ label: 'isAuthorOfPublication', filter: 'isAuthorOfPublication', configuration: 'default-relationships' }],
    });

    app.entityType('OrgUnit', {
      title: (item) => meta(item, 'organization.legalName') || meta(item, 'dc.title') || item.name,
      side: [
        thumb,
        f('ng:orgunit.page.dateestablished', ['organization.foundingDate']),
        f('ng:orgunit.page.city', ['organization.address.addressLocality']),
        f('ng:orgunit.page.country', ['organization.address.addressCountry']),
        f('ng:orgunit.page.id', ['dc.identifier']),
        { kind: 'uri', label: 'ng:orgunit.page.ror', fields: ['organization.identifier.ror'] },
      ],
      main: [
        rel('ng:item.page.publications', 'isPublicationOfOrgUnit'),
        f('ng:orgunit.page.description', ['dc.description'], { long: true }),
        { kind: 'full-link' },
      ],
      tabs: [
        { label: 'isOrgUnitOfPerson', filter: 'isOrgUnitOfPerson', configuration: 'person-relationships' },
        { label: 'isOrgUnitOfProject', filter: 'isOrgUnitOfProject', configuration: 'project-relationships' },
      ],
    });

    app.entityType('Project', {
      side: [
        thumb,
        f('ng:project.page.status', ['project.identifier.status']),
        { kind: 'authors', label: 'ng:project.page.contributor', fields: ['project.investigator', 'dc.contributor.other'], relation: null },
        f('ng:project.page.funder', ['project.identifier.funder']),
        f('ng:project.page.id', ['dc.identifier']),
        f('ng:project.page.expectedcompletion', ['project.identifier.expectedcompletion']),
      ],
      main: [
        rel('ng:item.page.authors', 'isPersonOfProject'),
        rel('ng:item.page.publications', 'isPublicationOfProject'),
        rel('ng:item.page.org-units', 'isOrgUnitOfProject'),
        f('ng:project.page.description', ['dc.description'], { long: true }),
        f('ng:project.page.keyword', ['dc.subject']),
        { kind: 'full-link' },
      ],
    });

    app.entityType('Journal', {
      side: [
        thumb,
        f('ng:journal.page.issn', ['creativeworkseries.issn']),
        f('ng:journal.page.publisher', ['creativework.publisher']),
        f('ng:journal.page.editor', ['creativework.editor']),
      ],
      main: [
        rel('ng:item.page.journal-volumes', 'isVolumeOfJournal'),
        f('ng:journal.page.description', ['dc.description'], { long: true }),
        { kind: 'full-link' },
      ],
      tabs: [{ label: 'isJournalOfPublication', filter: 'isJournalOfPublication', configuration: 'default-relationships' }],
    });

    app.entityType('JournalVolume', {
      side: [
        thumb,
        f('ng:journalvolume.page.volume', ['publicationvolume.volumeNumber']),
        f('ng:journalvolume.page.issuedate', ['creativework.datePublished']),
      ],
      main: [
        rel('ng:item.page.journal', 'isJournalOfVolume'),
        rel('ng:item.page.journal-issues', 'isIssueOfJournalVolume'),
        f('ng:journalvolume.page.description', ['dc.description'], { long: true }),
        { kind: 'full-link' },
      ],
    });

    app.entityType('JournalIssue', {
      side: [
        thumb,
        f('ng:journalvolume.page.volume', ['publicationvolume.volumeNumber']),
        f('ng:journalissue.page.number', ['publicationissue.issueNumber']),
        f('ng:journalissue.page.issuedate', ['creativework.datePublished']),
        f('ng:journalissue.page.journal-title', ['journal.title']),
        f('ng:journalissue.page.journal-issn', ['creativeworkseries.issn']),
      ],
      main: [
        rel('ng:item.page.journal-volume', 'isJournalVolumeOfIssue'),
        rel('ng:item.page.articles', 'isPublicationOfJournalIssue'),
        f('ng:journalissue.page.description', ['dc.description'], { long: true }),
        f('ng:journalissue.page.keyword', ['creativework.keywords']),
        { kind: 'full-link' },
      ],
    });
  },
};
