// Labels of the MyDSpace and workflow pages: dspace-angular's own texts for
// them (generated into angular-messages.mjs, used as "ng:" keys like the
// shared ones) and the few texts this frontend adds.

import angular from './angular-messages.mjs';

const registered = new WeakSet();

const own = {
  en: {
    'wf.reject.toggle': 'Reject',
    'wf.reason.required': 'Please enter a reason.',
    'wf.actions': 'Actions',
    'wf.supervision.choose-group': 'Choose a group',
    'wf.supervision.selected': 'Selected group',
    'wf.supervision.none': 'No groups found.',
    'wf.reviewers.members': 'Members of the group',
    'wf.reviewers.search': 'Search people',
    'wf.reviewers.select': 'Select',
    'wf.reviewers.selected': 'Selected reviewers',
    'wf.reviewers.none': 'No people found.',
    'wf.rating.stars': '{n} of {max}',
    'wf.not-found': 'The task is not available any more. It may have been claimed or completed by someone else.',
    'wf.upload.choose-collection': 'Upload a file into a new submission: choose a collection',
    'wf.upload.file': 'File',
    'wf.upload.submit': 'Upload',
    'wf.upload.collection': 'Collection',
    'wf.upload.help': 'Drop a file with metadata (e.g. BibTeX, RIS, CSV) or a file to deposit; a new submission is created from it.',
    'wf.new.entity': 'Choose the type of the new item',
    'wf.new.choose-collection': 'Choose a collection',
    'wf.view-in-angular': 'Open in dspace-angular',
    'wf.policies': 'Policies',
    'wf.results.count': '{from} - {to} of {total}',
  },
  pl: {
    'wf.reject.toggle': 'Odrzuć',
    'wf.reason.required': 'Podaj powód.',
    'wf.actions': 'Działania',
    'wf.supervision.choose-group': 'Wybierz grupę',
    'wf.supervision.selected': 'Wybrana grupa',
    'wf.supervision.none': 'Nie znaleziono grup.',
    'wf.reviewers.members': 'Członkowie grupy',
    'wf.reviewers.search': 'Szukaj osób',
    'wf.reviewers.select': 'Wybierz',
    'wf.reviewers.selected': 'Wybrani recenzenci',
    'wf.reviewers.none': 'Nie znaleziono osób.',
    'wf.rating.stars': '{n} z {max}',
    'wf.not-found': 'To zadanie nie jest już dostępne. Mogło zostać przejęte lub wykonane przez kogoś innego.',
    'wf.upload.choose-collection': 'Prześlij plik do nowego zgłoszenia: wybierz kolekcję',
    'wf.upload.file': 'Plik',
    'wf.upload.submit': 'Prześlij',
    'wf.upload.collection': 'Kolekcja',
    'wf.upload.help': 'Wybierz plik z metadanymi (np. BibTeX, RIS, CSV) albo plik do zdeponowania; powstanie z niego nowe zgłoszenie.',
    'wf.new.entity': 'Wybierz typ nowej pozycji',
    'wf.new.choose-collection': 'Wybierz kolekcję',
    'wf.view-in-angular': 'Otwórz w dspace-angular',
    'wf.policies': 'Polityki',
    'wf.results.count': '{from} - {to} z {total}',
  },
};

/** Registers the texts once per app (both plugins call it). */
export function useWorkflowMessages(app) {
  if (registered.has(app)) {
    return;
  }
  registered.add(app);
  const prefixed = {};
  for (const [lang, entries] of Object.entries(angular)) {
    prefixed[lang] = {};
    for (const [key, value] of Object.entries(entries)) {
      prefixed[lang][`ng:${key}`] = value;
    }
  }
  app.messages(prefixed);
  app.messages(own);
}
