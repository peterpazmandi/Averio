export const de = {
    inbox: {
        preferences: {
            trigger: 'Erinnerungen',
            title: 'E-Mail-Erinnerungen',
            help: 'E-Mails sind freiwillig und standardm��ig aus. An Tagen mit offenen Aufgaben erh�ltst du um 9:00 Uhr Budapester Zeit eine allgemeine �bersicht ohne Finanzdetails. Mitteilungen in der App bleiben aktiv.',
            emailEnabled: 'E-Mail-Erinnerungen erhalten',
            reimbursements: 'Kostenerstattungen',
            recurring: 'Wiederkehrende Transaktionen',
              pushCategoriesTitle: 'Web-Push-Kategorien',
              pushCategoriesHelp: 'W�hle aus, welche Mitteilungen dieses Ger�t anzeigen darf. E-Mail-Einstellungen bleiben getrennt.',
              pushReminders: 'Erinnerungen zu wiederkehrenden Transaktionen und Kostenerstattungen',
              pushHouseholdActivity: 'Transaktionen und Umbuchungen im Haushalt',
              pushTitle: 'Dieses Ger�t',
              pushEnable: 'Auf diesem Ger�t aktivieren',
              pushDisable: 'Auf diesem Ger�t ausschalten',
              permissionDenied: 'Mitteilungen sind in den Browsereinstellungen f�r Averio blockiert. �ndere dort die Berechtigung und versuche es erneut.',
              iosInstall: '�ffne Averio auf iPhone oder iPad in Safari, tippe auf "Teilen" und dann auf "Zum Home-Bildschirm". �ffne danach Averio �ber das neue Symbol und aktiviere hier die Mitteilungen.',
              pushState: {
                  checking: 'Ger�t wird gepr�ft ', unsupported: 'Dieser Browser oder diese Verbindung unterst�tzt Web Push nicht.',
                  'not-configured': 'Web Push wurde f�r diese Umgebung noch nicht eingerichtet.',
                  'install-required': 'F�ge Averio zum Home-Bildschirm hinzu und �ffne es dort, um Web Push zu verwenden.',
                  denied: 'Die Berechtigung ist in den Browsereinstellungen blockiert.', off: 'Web Push ist auf diesem Ger�t ausgeschaltet.',
                  on: 'Web Push ist auf diesem Ger�t eingeschaltet.', busy: 'Ger�t wird aktualisiert ', error: 'Web Push konnte auf diesem Ger�t nicht ge�ndert werden.',
              },
            saved: 'Einstellungen gespeichert.',
            saveError: 'Einstellungen konnten nicht gespeichert werden.',
        },
        title: 'Mitteilungen', bell: 'Mitteilungen, {{count}} ungelesen', error: 'Mitteilungen konnten nicht geladen werden.',
        empty: 'Alles erledigt', emptyHelp: 'Aufgaben, die deine Aufmerksamkeit brauchen, erscheinen hier.',
        readAll: 'Alle als gelesen markieren', markRead: 'Als gelesen markieren', dismiss: 'Ausblenden', review: 'Pr�fen',
        unread: 'Ungelesen', generic: 'Ein Eintrag braucht deine Aufmerksamkeit',
        focused: 'Eintrag aus deiner Mitteilung', showAll: 'Alle anzeigen',
        unavailable: 'Dieser Eintrag ist f�r dich nicht mehr verf�gbar.',
        types: {
            ReimbursementSubmissionDue: 'Reiche deine Kostenerstattung ein',
            ReimbursementPaymentOverdue: 'Pr�fe eine �berf�llige Kostenerstattung',
            RecurringConfirmationDue: 'Pr�fe eine wiederkehrende Transaktion',
            RecurringNeedsReview: 'Korrigiere eine wiederkehrende Regel',
            HouseholdTransactionCreated: 'Jemand hat eine Haushaltstransaktion hinzugef�gt',
            HouseholdTransactionUpdated: 'Jemand hat eine Haushaltstransaktion ge�ndert',
            HouseholdTransferCreated: 'Jemand hat eine f�r dich sichtbare Umbuchung erstellt',
            HouseholdTransferUpdated: 'Jemand hat eine f�r dich sichtbare Umbuchung ge�ndert',
        },
    },
    common: {
        infoAbout: "Informationen zu {{subject}}",
        appName: 'Averio',
        requestFailed: 'Anfrage fehlgeschlagen',
        reference: 'Referenz: {{reference}}',
        unexpectedError: 'Etwas ist schiefgelaufen',
        actions: {
            continue: 'Weiter',
            back: 'Zur�ck',
            next: 'Weiter',
            save: 'Speichern',
            saving: 'Wird gespeichert...',
            cancel: 'Abbrechen',
            close: 'Schlie�en',
            done: 'Fertig',
            edit: 'Bearbeiten',
            delete: 'L�schen',
            remove: 'Entfernen',
            retry: 'Erneut versuchen',
            confirm: 'Best�tigen',
            skip: 'Vorerst �berspringen',
            signOut: 'Abmelden',
            signingOut: 'Abmeldung...',
        },

        status: {
            loading: 'Wird geladen...',
            saving: 'Wird gespeichert...',
            success: 'Erfolgreich',
            error: 'Etwas ist schiefgelaufen',
        },

        yes: 'Ja',
        no: 'Nein',
        optional: 'Optional',
        required: 'Erforderlich',

        language: {
            label: 'Sprache',
            english: 'Englisch',
            german: 'Deutsch',
            hungarian: 'Ungarisch',
        },

        theme: {
            label: 'Darstellung',
            light: 'Hell',
            dark: 'Dunkel',
            system: 'System',
            switchToLight: 'Zum hellen Modus wechseln',
            switchToDark: 'Zum dunklen Modus wechseln',
        },
    },
    app: {
        navigation: {
            label: 'Hauptnavigation',
            dashboard: '�bersicht',
            accounts: 'Konten',
        },

        dashboard: {
            title: '�bersicht',
            description: 'Deine Haushaltsfinanzen an einem Ort.',
            viewAccounts: 'Konten ansehen',
        },

        accounts: {
            title: 'Konten',
            description: 'Deine gemeinsamen und pers�nlichen Konten.',
            empty: 'Du hast keine aktiven Konten.',
            recordedBalance: 'Erfasster Kontostand',
        },
    },
    preferences: {
        title: 'Anzeige und Sprache',
        language: {
            label: 'Sprache',
        },

        theme: {
            light: 'Hell',
            dark: 'Dunkel',
        },
    },

    authShell: {
        backToHome: 'Zur�ck zu Averio',
        eyebrow: 'Haushaltsfinanzen einfach im Blick',

        title:
            'Ein Ort f�r die Finanzen, die ihr gemeinsam verwaltet.',

        description:
            'Averio hilft dir, Konten, Transaktionen, Ziele und Haushaltsfinanzen �bersichtlich zu organisieren, ohne deine pers�nlichen Finanzen aus den Augen zu verlieren.',

        footer:
            'Deine Finanzen. Dein Haushalt. Deine Entscheidung.',
    },

    password: {
        mismatch:
            'Die Passw�rter stimmen nicht �berein.',

        strengthLabel:
            'Passwortst�rke',

        strength: {
            empty: 'Kein Passwort',
            weak: 'Schwach',
            fair: 'Ausreichend',
            strong: 'Stark',
            veryStrong: 'Sehr stark',
        },
        requirements: 'Verwende mindestens {{min}} Zeichen mit einer Mischung aus Buchstaben, Zahlen und Symbolen.',
        show: 'Passwort anzeigen',
        hide: 'Passwort verbergen',

        validation: {
            minimumLength: 'Das Passwort muss mindestens {{min}} Zeichen enthalten.',
            confirmRequired: 'Best�tige dein Passwort.',
            rejected: 'W�hle ein st�rkeres Passwort.',
        },
    },

    auth: {
        email: 'E-Mail-Adresse',
        password: 'Passwort',
        confirmPassword: 'Passwort best�tigen',

        login: {
            eyebrow: 'Willkommen zur�ck',
            title: 'Willkommen zur�ck',

            description:
                'Melde dich an, um deine Haushaltsfinanzen weiter zu verwalten.',

            rememberMe: 'Angemeldet bleiben',
            forgotPassword: 'Passwort vergessen?',

            submit: 'Anmelden',
            submitting: 'Anmeldung l�uft...',

            noAccount: 'Noch kein Konto?',
            createAccount: 'Konto erstellen',

            invalidCredentials:
                'Die E-Mail-Adresse oder das Passwort ist nicht korrekt.',

            emailNotVerified:
                'Deine E-Mail-Adresse wurde noch nicht best�tigt.',

            success:
                'Willkommen zur�ck.',
        },

        register: {
            eyebrow: 'Jetzt starten',

            title:
                'Erstelle dein Averio-Konto',

            description:
                'Erstelle dein Konto und verschaffe dir einen klareren �berblick �ber die Finanzen deines Haushalts.',

            passwordHint:
                'W�hle ein sicheres Passwort, das du nicht f�r andere Dienste verwendest.',

            submit:
                'Konto erstellen',

            submitting:
                'Konto wird erstellt...',

            hasAccount:
                'Du hast bereits ein Konto?',

            signIn:
                'Anmelden',

            successTitle:
                'Dein Konto wurde erstellt',

            successDescription:
                '�berpr�fe deinen Posteingang und best�tige deine E-Mail-Adresse, bevor du dich anmeldest.',

            termsPrefix:
                'Mit der Erstellung eines Kontos akzeptierst du Averios',

            terms:
                'Nutzungsbedingungen',

            privacy:
                'Datenschutzerkl�rung',

            termsJoin:
                'und',
        },

        forgot: {
            eyebrow:
                'Passwort wiederherstellen',

            title:
                'Passwort vergessen?',

            description:
                'Gib deine E-Mail-Adresse ein und wir senden dir einen Link zum Zur�cksetzen deines Passworts.',

            submit:
                'Link zum Zur�cksetzen senden',

            submitting:
                'Wird gesendet...',

            backToLogin:
                'Zur�ck zur Anmeldung',

            sentTitle:
                '�berpr�fe deinen Posteingang',

            sentDescription:
                'Falls ein Konto mit dieser E-Mail-Adresse existiert, haben wir dir Anweisungen zum Zur�cksetzen des Passworts gesendet.',
        },

        reset: {
            eyebrow:
                'Passwort wiederherstellen',

            title:
                'Neues Passwort erstellen',

            description:
                'W�hle ein neues Passwort f�r dein Averio-Konto.',

            newPassword:
                'Neues Passwort',

            confirmNewPassword:
                'Neues Passwort best�tigen',

            submit:
                'Passwort zur�cksetzen',

            submitting:
                'Passwort wird zur�ckgesetzt...',

            successTitle:
                'Passwort ge�ndert',

            successDescription:
                'Dein Passwort wurde erfolgreich zur�ckgesetzt. Du kannst dich jetzt mit deinem neuen Passwort anmelden.',

            backToLogin:
                'Zur�ck zur Anmeldung',

            continueToLogin:
                'Weiter zur Anmeldung',

            invalidLinkTitle:
                'Ung�ltiger Link',

            invalidLinkDescription:
                'Dieser Link zum Zur�cksetzen des Passworts ist ung�ltig oder abgelaufen. Fordere einen neuen Link an, um fortzufahren.',

            requestNewLink:
                'Neuen Link anfordern',
            invalidTitle: 'Ung�ltiger Link',
            invalidDescription:
                'Dieser Link zum Zur�cksetzen des Passworts ist ung�ltig oder abgelaufen. Fordere einen neuen Link an, um fortzufahren.',
            requestAnother: 'Neuen Link anfordern',
        },

        verify: {
            checkEmailTitle:
                '�berpr�fe deinen Posteingang',

            checkEmailDescription:
                'Wir haben eine Best�tigungs-E-Mail an {{email}} gesendet. �ffne die E-Mail und folge dem Link, um dein Konto zu best�tigen.',

            verifying:
                'E-Mail-Adresse wird best�tigt...',

            successTitle:
                'E-Mail-Adresse best�tigt',

            successDescription:
                'Deine E-Mail-Adresse wurde erfolgreich best�tigt. Du kannst jetzt mit Averio fortfahren.',

            failureTitle:
                'Best�tigung fehlgeschlagen',

            failureDescription:
                'Dieser Best�tigungslink ist ung�ltig oder abgelaufen.',

            continue:
                'Weiter zu Averio',

            backToLogin:
                'Zur�ck zur Anmeldung',
            failedTitle: 'Best�tigung fehlgeschlagen',
            failedDescription:
                'Dieser Best�tigungslink ist ung�ltig oder abgelaufen.',
            checkEmailDescriptionWithoutEmail:
                'Wir haben dir eine Best�tigungs-E-Mail gesendet. �ffne die E-Mail und folge dem Link, um dein Konto zu best�tigen.',
        },

        resend: {
            eyebrow:
                'E-Mail-Best�tigung',

            title:
                'Best�tigungs-E-Mail erneut senden',

            description:
                'Gib die E-Mail-Adresse ein, mit der du dein Averio-Konto erstellt hast. Wir senden dir einen neuen Best�tigungslink.',

            submit:
                'Best�tigungs-E-Mail erneut senden',

            submitting:
                'Wird gesendet...',

            successTitle:
                'Best�tigungs-E-Mail gesendet',

            successDescription:
                'Falls ein Konto mit dieser E-Mail-Adresse existiert und noch best�tigt werden muss, haben wir einen neuen Best�tigungslink gesendet. Bitte �berpr�fe deinen Posteingang.',

            backToLogin:
                'Zur�ck zur Anmeldung',

            link:
                'Best�tigungs-E-Mail erneut senden',
        },

        logout: {
            success:
                'Du wurdest abgemeldet.',
        },

        session: {
            expiredTitle:
                'Sitzung abgelaufen',

            expiredDescription:
                'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an, um fortzufahren.',

            unauthorizedTitle:
                'Anmeldung erforderlich',

            unauthorizedDescription:
                'Bitte melde dich an, um fortzufahren.',
        },
    },

    onboarding: {
        eyebrow: 'Willkommen bei Averio',

        title: 'Richte deinen Haushalt ein',

        description:
            'Mit ein paar Angaben k�nnen wir dein finanzielles Zuhause einrichten und Averio auf dich abstimmen.',

        householdOfOne:
            'Dein Haushalt beginnt mit dir. Du kannst sp�ter jemanden einladen, wenn ihr eure Finanzen gemeinsam verwalten m�chtet.',

        displayName: 'Dein Name',

        householdName: 'Name des Haushalts',

        country: 'Land',

        currency: 'Standardw�hrung',

        continue: 'Weiter',
        firstAccountNext:
            'Dein Profil und dein Finanzhaushalt sind gespeichert. Als N�chstes: F�ge dein erstes Konto hinzu.',
        common: {
            title:
                'Mach Averio zu deinem Averio',

            subtitle:
                'Mit wenigen Schritten k�nnen wir Averio an die Art anpassen, wie du deine Finanzen verwaltest.',

            step:
                'Schritt {{current}} von {{total}}',

            continue:
                'Weiter',

            saving:
                'Wird gespeichert...',

            saved:
                'Gespeichert',

            skip:
                'Vorerst �berspringen',

            finish:
                'Einrichtung abschlie�en',
        },

        welcome: {
            eyebrow:
                'Willkommen bei Averio',

            title:
                'Richten wir dein finanzielles Zuhause ein',

            description:
                'Averio organisiert deine Finanzen rund um einen Haushalt. Dieser Haushalt kann zun�chst nur aus dir bestehen und sp�ter wachsen, wenn du deine Finanzen mit jemandem gemeinsam verwalten m�chtest.',

            start:
                'Einrichtung starten',
        },

        profile: {
            title:
                'Erz�hl uns ein wenig �ber dich',

            description:
                'Damit k�nnen wir Averio besser auf dich abstimmen. Du kannst diese Angaben sp�ter jederzeit �ndern.',

            fullNameLabel:
                'Vollst�ndiger Name',

            fullNamePlaceholder:
                'Dein Name',

            countryLabel:
                'Land',

            countryPlaceholder:
                'Land ausw�hlen',

            genderLabel:
                'Geschlecht',

            genderPlaceholder:
                'Option ausw�hlen',

            genderMale:
                'M�nnlich',

            genderFemale:
                'Weiblich',

            genderOther:
                'Andere',

            genderPreferNotToSay:
                'Keine Angabe',
        },

        household: {
            eyebrow:
                'Dein Haushalt',

            title:
                'Beginne mit deinem Haushalt',

            description:
                'Jedes Averio-Konto geh�rt zu einem Haushalt. Zu Beginn kann das einfach dein pers�nlicher Haushalt sein.',

            householdOfOneTitle:
                'Alleine starten',

            householdOfOneDescription:
                'Erstelle einen Haushalt nur f�r dich. Sp�ter kannst du jemanden einladen oder einem anderen Haushalt beitreten, ohne deine Finanzen neu aufbauen zu m�ssen.',

            createTitle:
                'Erstelle deinen Haushalt',

            nameLabel:
                'Name des Haushalts',

            namePlaceholder:
                'z. B. Mein Haushalt',

            defaultName:
                'Mein Haushalt',

            helper:
                'Der Name dient lediglich dazu, deinen Haushalt innerhalb von Averio leichter zu erkennen.',

            privacyTitle:
                'Du beh�ltst die Kontrolle',

            privacyDescription:
                'Ein gemeinsamer Haushalt bedeutet nicht automatisch, dass jedes Konto oder jede Transaktion geteilt werden muss.',
        },

        firstAccount: {
            eyebrow:
                'Dein erstes Konto',

            title:
                'F�ge das Konto hinzu, das du am h�ufigsten verwendest',

            description:
                'Konten sind der Ausgangspunkt f�r Averio, um zu verstehen, wo sich dein Geld befindet.',

            nameLabel:
                'Kontoname',

            namePlaceholder:
                'z. B. Hauptkonto',

            typeLabel:
                'Kontotyp',

            typePlaceholder:
                'Kontotyp ausw�hlen',

            currencyLabel:
                'W�hrung',

            currencyPlaceholder:
                'W�hrung ausw�hlen',

            balanceLabel:
                'Aktueller Kontostand',

            balancePlaceholder:
                '0,00',

            balanceHelper:
                'Gib den aktuell verf�gbaren Kontostand dieses Kontos ein.',

            skipDescription:
                'Du kannst diesen Schritt auch �berspringen und sp�ter ein Konto hinzuf�gen.',
        },

        complete: {
            title:
                'Averio ist bereit',

            description:
                'Dein Haushalt wurde eingerichtet. Jetzt kannst du Konten, Transaktionen und Ziele hinzuf�gen.',

            action:
                'Weiter zu Averio',
        },

        resume: {
            title:
                'Einrichtung fortsetzen',

            description:
                'Wir haben deinen Fortschritt gespeichert. Du kannst dort weitermachen, wo du aufgeh�rt hast.',

            action:
                'Einrichtung fortsetzen',
        },

        stepProgress: 'Schritt {{current}} von {{total}}',
        finishSetup: 'Einrichtung abschlie�en',
        setupCompleted: 'Deine Einrichtung ist abgeschlossen.',

        steps: {
            profile: '�ber dich',
            household: 'Dein Finanzhaushalt',
            firstAccount: 'Dein erstes Konto',
        },

        account: {
            name: 'Kontoname',
            type: 'Kontotyp',
            checking: 'Bankkonto',
            savings: 'Sparkonto',
            cash: 'Bargeld',
            creditCard: 'Kreditkarte',

            sharing: 'F�r wen ist dieses Konto?',
            shared: 'Gemeinsames Haushaltskonto',
            personalVisible: 'Mein Konto, f�r den Haushalt sichtbar',
            private: 'Mein privates Konto',

            privateHelp:
                'Nur du kannst dieses Konto sehen. Es wird nicht in Haushaltssummen ber�cksichtigt.',
            visibleHelp:
                'Haushaltsmitglieder k�nnen dieses Konto sehen, auch Personen, die du sp�ter einl�dst.',
            includeInReports: 'In Haushaltsberichte einbeziehen',

            currency: 'Kontow�hrung',
            currencyHelp:
                'Diese kann von deiner Berichtsw�hrung abweichen. Nach dem Erstellen des Kontos kann sie nicht ge�ndert werden.',

            balanceKind: 'Kreditkartensaldo',
            owed: 'Offener Betrag',
            credit: 'Guthaben',
            balance: 'Kontostand',
            balanceDate: 'Kontostand am Ende des Tages',
            balanceHelp:
                'Gib den Kontostand am Ende des ausgew�hlten Tages in der Kontow�hrung ein.',

            invalidBalance: 'Gib einen g�ltigen Kontostand ein.',
            enterPositiveAmount:
                'Gib null oder einen positiven Betrag ein. W�hle aus, ob es sich um einen offenen Betrag oder ein Guthaben handelt.',
        },
    },

    navigation: {
        dashboard: '�bersicht',
        household: 'Haushalt',
        accounts: 'Konten',
        transactions: 'Transaktionen',
        recurringTransactions: 'Wiederkehrende Transaktionen',
        goals: 'Ziele',
        statistics: 'Statistiken',
        settings: 'Einstellungen',
        profile: 'Profil',
    },

    dashboard: {
        title:
            '�bersicht',

        householdOverview:
            'Haushalts�bersicht',

        currentBalance:
            'Aktueller Kontostand',

        monthlyIncome:
            'Einnahmen in diesem Monat',

        monthlyExpenses:
            'Ausgaben in diesem Monat',

        latestTransactions:
            'Letzte Transaktionen',

        spendingByCategory:
            'Ausgaben nach Kategorie',

        viewAllTransactions:
            'Alle Transaktionen anzeigen',

        empty: {
            title:
                'Hier beginnt deine finanzielle �bersicht',

            description:
                'F�ge ein Konto und deine ersten Transaktionen hinzu, um deine �bersicht aufzubauen.',
        },
        greeting: 'Hallo, {{name}}',
        recordedBalanceHelp:
            'Diese �bersicht verwendet deine erfassten Kontost�nde. Transaktionen werden noch nicht ber�cksichtigt.',

        householdBalances: 'Erfasste Haushaltssalden',
        reportingCurrency: 'Berichtsw�hrung: {{currency}}',
        noConversion:
            'Jede W�hrung wird separat angezeigt. Es erfolgt keine W�hrungsumrechnung.',
        noReportedAccounts:
            'Keine aktiven Konten sind in den Haushaltsberichten enthalten.',

        recordedOn: 'Erfasst zum Ende des Tages {{date}}',
        recordedBetween: 'Stichtage: {{from}}-{{to}}',

        accountsTitle: 'Deine Konten',
        manageAccounts: 'Konten verwalten',
        noActiveAccounts: 'Du hast keine aktiven Konten.',

        privateAccount: 'Privat  nicht in Haushaltsberichten enthalten',
        includedAccount: 'In Haushaltsberichten enthalten',
        excludedAccount: 'Nicht in Haushaltsberichten enthalten',
    },

    household: {
        title:
            'Haushalt',

        description:
            'Verwalte die Personen und die finanzielle Struktur deines Haushalts.',

        members:
            'Mitglieder',

        member:
            'Mitglied',

        owner:
            'Eigent�mer',

        you:
            'Du',

        householdName:
            'Name des Haushalts',

        createdAt:
            'Erstellt',

        inviteMember:
            'Mitglied einladen',

        leaveHousehold:
            'Haushalt verlassen',

        personalHousehold:
            'Pers�nlicher Haushalt',

        sharedHousehold:
            'Gemeinsamer Haushalt',

        empty: {
            title:
                'Dein Haushalt beginnt mit dir',

            description:
                'Du kannst Averio alleine nutzen oder jemanden einladen, sobald ihr eure Finanzen gemeinsam verwalten m�chtet.',
        },
    },

    accounts: {
        title:
            'Konten',

        description:
            'Sieh, wo sich das Geld deines Haushalts befindet.',

        addAccount:
            'Konto hinzuf�gen',

        accountName:
            'Kontoname',

        accountType:
            'Kontotyp',

        currency:
            'W�hrung',

        balance:
            'Kontostand',

        types: {
            checking:
                'Girokonto',

            savings:
                'Sparkonto',

            cash:
                'Bargeld',

            credit:
                'Kreditkarte',
        },

        empty: {
            title:
                'Noch keine Konten',

            description:
                'F�ge dein erstes Konto hinzu, um Kontost�nde und Transaktionen zu erfassen.',

            action:
                'Konto hinzuf�gen',
        },
    },

    transactions: {
        title:
            'Transaktionen',

        addTransaction:
            'Transaktion hinzuf�gen',

        income:
            'Einnahme',

        expense:
            'Ausgabe',

        transfer:
            '�berweisung',

        date:
            'Datum',

        account:
            'Konto',

        category:
            'Kategorie',

        amount:
            'Betrag',

        merchant:
            'H�ndler',

        description:
            'Beschreibung',

        recurring:
            'Wiederkehrend',

        latest:
            'Letzte Transaktionen',

        empty: {
            title:
                'Noch keine Transaktionen',

            description:
                'Sobald du Transaktionen hinzuf�gst, werden sie hier angezeigt.',
        },
    },

    goals: {
        title:
            'Ziele',

        addGoal:
            'Ziel hinzuf�gen',

        targetAmount:
            'Zielbetrag',

        currentAmount:
            'Aktueller Betrag',

        targetDate:
            'Zieldatum',

        empty: {
            title:
                'Noch keine Ziele',

            description:
                'Erstelle ein finanzielles Ziel und verfolge den Fortschritt deines Haushalts.',
        },
    },

    statistics: {
        title:
            'Statistiken',

        income:
            'Einnahmen',

        expenses:
            'Ausgaben',

        balance:
            'Saldo',

        categories:
            'Kategorien',

        period:
            'Zeitraum',

        thisMonth:
            'Dieser Monat',

        lastMonth:
            'Letzter Monat',

        thisYear:
            'Dieses Jahr',
    },

    validation: {
        required:
            'Dieses Feld ist erforderlich.',

        invalidEmail:
            'Gib eine g�ltige E-Mail-Adresse ein.',

        passwordTooShort:
            'Das Passwort muss mindestens {{min}} Zeichen enthalten.',

        passwordsDoNotMatch:
            'Die Passw�rter stimmen nicht �berein.',

        invalidAmount:
            'Gib einen g�ltigen Betrag ein.',

        amountMustBePositive:
            'Der Betrag muss gr��er als null sein.',

        nameTooLong:
            'Der Name darf h�chstens {{max}} Zeichen enthalten.',

        invalidSelection:
            'W�hle eine g�ltige Option aus.',
    },

    errors: {
        genericTitle:
            'Etwas ist schiefgelaufen',

        genericDescription:
            'Wir konnten deine Anfrage nicht abschlie�en. Bitte versuche es erneut.',

        networkTitle:
            'Verbindungsproblem',

        networkDescription:
            'Averio konnte nicht erreicht werden. �berpr�fe deine Verbindung und versuche es erneut.',

        unauthorized:
            'Du bist nicht berechtigt, diese Aktion auszuf�hren.',

        forbidden:
            'Du hast keinen Zugriff auf diese Ressource.',

        notFound:
            'Die angeforderte Ressource wurde nicht gefunden.',

        conflict:
            'Diese Aktion steht im Konflikt mit dem aktuellen Zustand deiner Daten.',

        validation:
            'Einige deiner Eingaben m�ssen �berpr�ft werden.',
    },

    notifications: {
        changesSaved:
            '�nderungen gespeichert.',

        accountCreated:
            'Konto erfolgreich erstellt.',

        accountUpdated:
            'Konto erfolgreich aktualisiert.',

        householdCreated:
            'Haushalt erfolgreich erstellt.',

        profileUpdated:
            'Profil erfolgreich aktualisiert.',

        transactionCreated:
            'Transaktion erfolgreich hinzugef�gt.',

        goalCreated:
            'Ziel erfolgreich erstellt.',
    },

    accessibility: {
        openMenu:
            'Men� �ffnen',

        closeMenu:
            'Men� schlie�en',

        showPassword:
            'Passwort anzeigen',

        hidePassword:
            'Passwort ausblenden',

        openLanguageSelector:
            'Sprache �ndern',

        openThemeSelector:
            'Darstellung �ndern',

        logoAlt:
            'Averio',
    },

    notFound: {
        code:
            '404',

        title:
            'Seite nicht gefunden',

        description:
            'Die gesuchte Seite existiert nicht oder wurde m�glicherweise verschoben.',

        action:
            'Zur �bersicht',
    },
} as const

