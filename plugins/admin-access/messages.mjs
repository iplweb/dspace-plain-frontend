// Texts of the access control pages that dspace-angular does not have
// (it does these steps with JavaScript widgets).
export default {
  en: {
    'access.add': 'Add',
    'access.remove': 'Remove',
    'access.bulk.apply-selection': 'Update selection',
    'access.bulk.no-selection': 'Select at least one object first (step 1).',
    'access.bulk.nothing': 'Switch on the item or the bitstream changes.',
    'access.bulk.too-many': '{count} objects were selected; one run takes at most {max}: only the first {max} are used. Run the rest afterwards.',
    'access.two-factor.reset': 'Turn off two-factor login',
    'access.two-factor.question': 'Turn off the two-factor login of {name} ({email})? The authenticator app, security keys and recovery codes of this account stop working, and the password alone will be enough to log in. First make sure that the request really comes from this person.',
    'access.two-factor.done': 'The two-factor login of {email} is off.',
    'access.two-factor.failed': 'The two-factor login of {email} could not be turned off.',
  },
  pl: {
    'access.add': 'Dodaj',
    'access.remove': 'Usuń',
    'access.bulk.apply-selection': 'Zaktualizuj wybór',
    'access.bulk.no-selection': 'Najpierw wybierz co najmniej jeden obiekt (krok 1).',
    'access.bulk.nothing': 'Włącz zmiany dla rekordu albo dla plików.',
    'access.bulk.too-many': 'Wybrano {count} obiektów; jedno uruchomienie obejmuje najwyżej {max}: użyte zostanie tylko pierwsze {max}. Resztę uruchom potem.',
    'access.two-factor.reset': 'Wyłącz logowanie dwuskładnikowe',
    'access.two-factor.question': 'Wyłączyć logowanie dwuskładnikowe konta {name} ({email})? Aplikacja z kodami, klucze sprzętowe i kody zapasowe tego konta przestaną działać, a do zalogowania wystarczy samo hasło. Najpierw upewnij się, że prosi o to naprawdę ta osoba.',
    'access.two-factor.done': 'Logowanie dwuskładnikowe konta {email} jest wyłączone.',
    'access.two-factor.failed': 'Nie udało się wyłączyć logowania dwuskładnikowego konta {email}.',
  },
};
