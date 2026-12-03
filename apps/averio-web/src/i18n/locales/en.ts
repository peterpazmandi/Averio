export const en = {
    inbox: {
        preferences: {
            trigger: 'Reminders',
            title: 'Email reminders',
            help: 'Email is optional and off by default. One generic reminder digest is sent at 9:00 AM Budapest time on days with eligible unread tasks. It contains no financial details. In-app notifications stay on.',
            emailEnabled: 'Send me email reminders',
            reimbursements: 'Reimbursement claims',
            recurring: 'Recurring transactions',
              pushCategoriesTitle: 'Web Push categories',
              pushCategoriesHelp: 'Choose which notifications this device may show. Email preferences stay separate.',
              pushReminders: 'Recurring and reimbursement reminders',
              pushHouseholdActivity: 'Household transaction and transfer activity',
              pushTitle: 'This device',
              pushEnable: 'Enable on this device',
              pushDisable: 'Turn off on this device',
              permissionDenied: 'Notifications are blocked for Averio in your browser settings. Change that permission there, then try again.',
              iosInstall: 'On iPhone or iPad, open Averio in Safari, tap Share, choose Add to Home Screen, then open Averio from the new Home Screen icon and enable notifications here.',
              pushState: {
                  checking: 'Checking this device', unsupported: 'This browser or connection does not support Web Push.',
                  'not-configured': 'Web Push has not been configured for this environment yet.',
                  'install-required': 'Add Averio to your Home Screen and open it there to use Web Push.',
                  denied: 'Permission is blocked in browser settings.', off: 'Web Push is off on this device.',
                  on: 'Web Push is on for this device.', busy: 'Updating this device', error: 'Could not update Web Push on this device.',
              },
            saved: 'Preferences saved.',
            saveError: 'Could not save preferences.',
        },
        title: 'Notifications', bell: 'Notifications, {{count}} unread', error: 'Could not load notifications.',
        empty: 'You're all caught up', emptyHelp: 'Tasks that need your attention will appear here.',
        readAll: 'Mark all as read', markRead: 'Mark as read', dismiss: 'Dismiss', review: 'Review',
        unread: 'Unread', generic: 'An item needs your attention',
        focused: 'Showing the item from your notification', showAll: 'Show all',
        unavailable: 'This item is no longer available to you.',
        types: {
            ReimbursementSubmissionDue: 'Submit your reimbursement claim',
            ReimbursementPaymentOverdue: 'Check an overdue reimbursement',
            RecurringConfirmationDue: 'Review a recurring transaction',
            RecurringNeedsReview: 'Fix a recurring transaction rule',
            HouseholdTransactionCreated: 'Someone added a household transaction',
            HouseholdTransactionUpdated: 'Someone changed a household transaction',
            HouseholdTransferCreated: 'Someone created a transfer you can see',
            HouseholdTransferUpdated: 'Someone changed a transfer you can see',
        },
    },
    common: {
        infoAbout: "About {{subject}}",
        appName: 'Averio',
        requestFailed: 'Request failed',
        reference: 'Reference: {{reference}}',
        unexpectedError: 'Something went wrong',
        actions: {
            continue: 'Continue',
            back: 'Back',
            next: 'Next',
            save: 'Save',
            saving: 'Saving...',
            cancel: 'Cancel',
            close: 'Close',
            done: 'Done',
            edit: 'Edit',
            delete: 'Delete',
            remove: 'Remove',
            retry: 'Try again',
            confirm: 'Confirm',
            skip: 'Skip for now',
            signOut: 'Sign out',
            signingOut: 'Signing out...',
        },

        status: {
            loading: 'Loading...',
            saving: 'Saving...',
            success: 'Success',
            error: 'Something went wrong',
        },

        yes: 'Yes',
        no: 'No',
        optional: 'Optional',
        required: 'Required',

        language: {
            label: 'Language',
            english: 'English',
            german: 'German',
            hungarian: 'Hungarian',
        },

        theme: {
            label: 'Theme',
            light: 'Light',
            dark: 'Dark',
            system: 'System',
            switchToLight: 'Switch to light mode',
            switchToDark: 'Switch to dark mode',
        },
    },
    app: {
        navigation: {
            label: 'Main navigation',
            dashboard: 'Dashboard',
            accounts: 'Accounts',
        },

        dashboard: {
            title: 'Dashboard',
            description: 'Your household finances in one place.',
            viewAccounts: 'View accounts',
        },

        accounts: {
            title: 'Accounts',
            description: 'Your shared and personal accounts.',
            empty: 'You have no active accounts.',
            recordedBalance: 'Recorded balance',
        },
    },
    preferences: {
        title: 'Display and language',
        language: {
            label: 'Language',
        },

        theme: {
            light: 'Light',
            dark: 'Dark',
        },
    },
    authShell: {
        backToHome: 'Back to Averio',
        eyebrow: 'Household finances made clearer',
        title: 'One place for the money you manage together.',
        description:
            'Averio helps you organize accounts, transactions, goals and household finances without losing sight of your personal money.',
        footer: 'Your finances. Your household. Your way.',
    },

    password: {
        mismatch: 'The passwords do not match.',
        strengthLabel: 'Password strength',

        strength: {
            empty: 'No password',
            weak: 'Weak',
            fair: 'Fair',
            strong: 'Strong',
            veryStrong: 'Very strong',
        },
        requirements: 'Use at least {{min}} characters with a mix of letters, numbers and symbols.',
        show: 'Show password',
        hide: 'Hide password',

        validation: {
            minimumLength: 'Password must contain at least {{min}} characters.',
            confirmRequired: 'Confirm your password.',
            rejected: 'Choose a stronger password.',
        },
    },

    auth: {
        email: 'Email address',
        password: 'Password',
        confirmPassword: 'Confirm password',

        login: {
            eyebrow: 'Welcome back',
            title: 'Welcome back',
            description:
                'Sign in to continue managing your household finances.',

            rememberMe: 'Remember me',
            forgotPassword: 'Forgot password?',

            submit: 'Sign in',
            submitting: 'Signing in...',

            noAccount: "Don't have an account?",
            createAccount: 'Create account',

            invalidCredentials:
                'The email address or password is incorrect.',

            emailNotVerified:
                'Your email address has not been verified yet.',

            success: 'Welcome back.',
        },

        register: {
            eyebrow: 'Get started',
            title: 'Create your Averio account',
            description:
                'Create your account and start building a clearer picture of your household finances.',

            passwordHint:
                "Choose a secure password that you don't use elsewhere.",

            submit: 'Create account',
            submitting: 'Creating account...',

            hasAccount: 'Already have an account?',
            signIn: 'Sign in',

            successTitle: 'Your account has been created',
            successDescription:
                'Check your inbox to verify your email address before signing in.',

            termsPrefix:
                "By creating an account, you agree to Averio's",
            terms: 'Terms of Service',
            privacy: 'Privacy Policy',
            termsJoin: 'and',
        },

        forgot: {
            eyebrow: 'Password recovery',
            title: 'Forgot your password?',
            description:
                "Enter your email address and we'll send you a link to reset your password.",

            submit: 'Send reset link',
            submitting: 'Sending...',

            backToLogin: 'Back to sign in',

            sentTitle: 'Check your inbox',
            sentDescription:
                "If an account exists for this email address, we've sent instructions for resetting the password.",
        },

        reset: {
            eyebrow: 'Password recovery',
            title: 'Create a new password',
            description:
                'Choose a new password for your Averio account.',

            newPassword: 'New password',
            confirmNewPassword: 'Confirm new password',

            submit: 'Reset password',
            submitting: 'Resetting password...',

            successTitle: 'Password changed',
            successDescription:
                'Your password has been reset successfully. You can now sign in with your new password.',

            backToLogin: 'Back to sign in',
            continueToLogin: 'Continue to sign in',

            invalidLinkTitle: 'Invalid reset link',
            invalidLinkDescription:
                'This password reset link is invalid or has expired. Request a new one to continue.',

            requestNewLink: 'Request a new reset link',
            invalidTitle: 'Invalid reset link',
            invalidDescription:
                'This password reset link is invalid or has expired. Request a new one to continue.',
            requestAnother: 'Request a new reset link',
        },

        verify: {
            checkEmailTitle: 'Check your inbox',

            checkEmailDescription:
                "We've sent a verification email to {{email}}. Open the email and follow the link to verify your account.",

            verifying: 'Verifying your email...',

            successTitle: 'Email verified',
            successDescription:
                'Your email address has been verified successfully. You can now continue to Averio.',

            failureTitle: 'Verification failed',
            failureDescription:
                'This verification link is invalid or has expired.',

            continue: 'Continue to Averio',
            backToLogin: 'Back to sign in',
            failedTitle: 'Verification failed',
            failedDescription:
                'This verification link is invalid or has expired.',
            checkEmailDescriptionWithoutEmail:
                'We sent you a verification email. Open the email and follow the link to verify your account.',
        },

        resend: {
            eyebrow: 'Email verification',
            title: 'Resend verification email',

            description:
                "Enter the email address you used to create your Averio account and we'll send you a new verification link.",

            submit: 'Resend verification email',
            submitting: 'Sending...',

            successTitle: 'Verification email sent',

            successDescription:
                "If an account exists for this email address and still needs verification, we've sent a new verification link. Please check your inbox.",

            backToLogin: 'Back to sign in',

            link: 'Resend verification email',
        },

        logout: {
            success: 'You have been signed out.',
        },

        session: {
            expiredTitle: 'Session expired',

            expiredDescription:
                'Your session has expired. Please sign in again to continue.',

            unauthorizedTitle: 'Sign in required',

            unauthorizedDescription:
                'Please sign in to continue.',
        },
    },

    onboarding: {
        eyebrow: 'Welcome to Averio',

        title: 'Set up your household',

        description:
            'A few details will help us create your financial home and personalize Averio for you.',

        householdOfOne:
            'Your household starts with you. You can invite someone later when you are ready to manage finances together.',

        displayName: 'Your name',

        householdName: 'Household name',

        country: 'Country',

        currency: 'Default currency',

        continue: 'Continue',
        firstAccountNext:
            'Your profile and financial home are saved. Next: add your first account.',
        common: {
            title: 'Make Averio yours',

            subtitle:
                'A few quick steps will help us prepare Averio for the way you manage money.',

            step: 'Step {{current}} of {{total}}',

            continue: 'Continue',
            saving: 'Saving...',
            saved: 'Saved',
            skip: 'Skip for now',
            finish: 'Finish setup',
        },

        welcome: {
            eyebrow: 'Welcome to Averio',

            title: "Let's set up your financial home",

            description:
                'Averio organizes your finances around a household. That household can start with just you and grow later if you decide to manage money with someone else.',

            start: 'Start setup',
        },

        profile: {
            title: 'Tell us a little about you',

            description:
                'This helps personalize Averio. You can change these details later.',

            fullNameLabel: 'Full name',
            fullNamePlaceholder: 'Your name',

            countryLabel: 'Country',
            countryPlaceholder: 'Select your country',

            genderLabel: 'Gender',
            genderPlaceholder: 'Select an option',

            genderMale: 'Male',
            genderFemale: 'Female',
            genderOther: 'Other',
            genderPreferNotToSay: 'Prefer not to say',
        },

        household: {
            eyebrow: 'Your household',
            title: 'Start with your household',

            description:
                'Every Averio account belongs to a household. For now, this can simply be your own personal household.',

            householdOfOneTitle: 'Start on your own',

            householdOfOneDescription:
                'Create a household with just you. You can invite or join someone later without rebuilding your finances.',

            createTitle: 'Create your household',

            nameLabel: 'Household name',
            namePlaceholder: 'e.g. My household',
            defaultName: 'My household',

            helper:
                'The name is only used to help identify your household inside Averio.',

            privacyTitle: 'You stay in control',

            privacyDescription:
                "Joining a household doesn't automatically mean every financial account or transaction has to become shared.",
        },

        firstAccount: {
            eyebrow: 'Your first account',

            title: 'Add the account you use most',

            description:
                'Accounts give Averio the starting point for understanding where your money lives.',

            nameLabel: 'Account name',
            namePlaceholder: 'e.g. Main checking account',

            typeLabel: 'Account type',
            typePlaceholder: 'Select account type',

            currencyLabel: 'Currency',
            currencyPlaceholder: 'Select currency',

            balanceLabel: 'Current balance',
            balancePlaceholder: '0.00',

            balanceHelper:
                'Use the balance currently available on this account.',

            skipDescription:
                'You can also skip this step and create an account later.',
        },

        complete: {
            title: "You're ready to use Averio",

            description:
                'Your household is set up. You can now start adding accounts, transactions and goals.',

            action: 'Continue to Averio',
        },

        resume: {
            title: 'Continue your setup',

            description:
                'We saved your progress, so you can continue where you left off.',

            action: 'Continue setup',
        },
        stepProgress: 'Step {{current}} of {{total}}',
        finishSetup: 'Finish setup',
        setupCompleted: 'Your setup is complete.',

        steps: {
            profile: 'About you',
            household: 'Your financial home',
            firstAccount: 'Your first account',
        },

        account: {
            name: 'Account name',
            type: 'Account type',
            checking: 'Bank account',
            savings: 'Savings',
            cash: 'Cash',
            creditCard: 'Credit card',

            sharing: 'Who is this account for?',
            shared: 'Shared household account',
            personalVisible: 'My account, visible to the household',
            private: 'My private account',

            privateHelp:
                'Only you can see this account. It is excluded from household totals.',
            visibleHelp:
                'Household members, including people you invite later, can see this account.',
            includeInReports: 'Include in household reports',

            currency: 'Account currency',
            currencyHelp:
                'This can differ from your reporting currency. It cannot be changed after the account is created.',

            balanceKind: 'Credit card balance',
            owed: 'Amount owed',
            credit: 'Credit balance',
            balance: 'Balance',
            balanceDate: 'Balance at the end of',
            balanceHelp:
                'Enter the balance at the end of the selected date, in the account currency.',

            invalidBalance: 'Enter a valid balance.',
            enterPositiveAmount:
                'Enter zero or a positive amount. Use the balance selection to indicate debt or credit.',
        },
    },

    navigation: {
        dashboard: 'Dashboard',
        household: 'Household',
        accounts: 'Accounts',
        transactions: 'Transactions',
        recurringTransactions: 'Recurring transactions',
        goals: 'Goals',
        statistics: 'Statistics',
        settings: 'Settings',
        profile: 'Profile',
    },

    dashboard: {
        title: 'Dashboard',

        householdOverview: 'Household overview',
        currentBalance: 'Current balance',

        monthlyIncome: 'Income this month',
        monthlyExpenses: 'Expenses this month',

        latestTransactions: 'Latest transactions',
        spendingByCategory: 'Spending by category',

        viewAllTransactions: 'View all transactions',

        empty: {
            title: 'Your financial picture starts here',

            description:
                'Add an account and your first transactions to start building your dashboard.',
        },
        greeting: 'Hello, {{name}}',
        recordedBalanceHelp:
            'This overview uses your recorded balances. It does not yet include transaction activity.',

        householdBalances: 'Recorded household balances',
        reportingCurrency: 'Reporting currency: {{currency}}',
        noConversion:
            'Each currency is shown separately. No currency conversion is applied.',
        noReportedAccounts:
            'No active accounts are included in household reports.',

        recordedOn: 'Recorded at the end of {{date}}',
        recordedBetween: 'Balance dates: {{from}}-{{to}}',

        accountsTitle: 'Your accounts',
        manageAccounts: 'Manage accounts',
        noActiveAccounts: 'You have no active accounts.',

        privateAccount: 'Private  excluded from household reports',
        includedAccount: 'Included in household reports',
        excludedAccount: 'Excluded from household reports',
    },

    household: {
        title: 'Household',

        description:
            'Manage the people and financial structure that make up your household.',

        members: 'Members',
        member: 'Member',
        owner: 'Owner',
        you: 'You',

        householdName: 'Household name',
        createdAt: 'Created',

        inviteMember: 'Invite member',
        leaveHousehold: 'Leave household',

        personalHousehold: 'Personal household',
        sharedHousehold: 'Shared household',

        empty: {
            title: 'Your household starts with you',

            description:
                "You can keep using Averio on your own or invite someone when you're ready to manage finances together.",
        },
    },

    accounts: {
        title: 'Accounts',

        description:
            "See where your household's money is held.",

        addAccount: 'Add account',

        accountName: 'Account name',
        accountType: 'Account type',
        currency: 'Currency',
        balance: 'Balance',

        types: {
            checking: 'Checking account',
            savings: 'Savings account',
            cash: 'Cash',
            credit: 'Credit card',
        },

        empty: {
            title: 'No accounts yet',

            description:
                'Add your first account to start tracking balances and transactions.',

            action: 'Add account',
        },
    },

    transactions: {
        title: 'Transactions',

        addTransaction: 'Add transaction',

        income: 'Income',
        expense: 'Expense',
        transfer: 'Transfer',

        date: 'Date',
        account: 'Account',
        category: 'Category',
        amount: 'Amount',

        merchant: 'Merchant',
        description: 'Description',

        recurring: 'Recurring',
        latest: 'Latest transactions',

        empty: {
            title: 'No transactions yet',

            description:
                'Your transactions will appear here once you start adding them.',
        },
    },

    goals: {
        title: 'Goals',

        addGoal: 'Add goal',

        targetAmount: 'Target amount',
        currentAmount: 'Current amount',
        targetDate: 'Target date',

        empty: {
            title: 'No goals yet',

            description:
                "Create a financial goal and track your household's progress toward it.",
        },
    },

    statistics: {
        title: 'Statistics',

        income: 'Income',
        expenses: 'Expenses',
        balance: 'Balance',

        categories: 'Categories',
        period: 'Period',

        thisMonth: 'This month',
        lastMonth: 'Last month',
        thisYear: 'This year',
    },

    validation: {
        required: 'This field is required.',

        invalidEmail:
            'Enter a valid email address.',

        passwordTooShort:
            'Password must contain at least {{min}} characters.',

        passwordsDoNotMatch:
            'The passwords do not match.',

        invalidAmount:
            'Enter a valid amount.',

        amountMustBePositive:
            'The amount must be greater than zero.',

        nameTooLong:
            'The name must contain no more than {{max}} characters.',

        invalidSelection:
            'Select a valid option.',
    },

    errors: {
        genericTitle: 'Something went wrong',

        genericDescription:
            "We couldn't complete your request. Please try again.",

        networkTitle: 'Connection problem',

        networkDescription:
            "We couldn't reach Averio. Check your connection and try again.",

        unauthorized:
            "You don't have permission to perform this action.",

        forbidden:
            "You don't have access to this resource.",

        notFound:
            'The requested resource could not be found.',

        conflict:
            'This action conflicts with the current state of your data.',

        validation:
            'Some of the information you entered needs attention.',
    },

    notifications: {
        changesSaved:
            'Changes saved.',

        accountCreated:
            'Account created successfully.',

        accountUpdated:
            'Account updated successfully.',

        householdCreated:
            'Household created successfully.',

        profileUpdated:
            'Profile updated successfully.',

        transactionCreated:
            'Transaction added successfully.',

        goalCreated:
            'Goal created successfully.',
    },

    accessibility: {
        openMenu: 'Open menu',
        closeMenu: 'Close menu',

        showPassword: 'Show password',
        hidePassword: 'Hide password',

        openLanguageSelector: 'Change language',
        openThemeSelector: 'Change theme',

        logoAlt: 'Averio',
    },

    notFound: {
        code: '404',

        title: 'Page not found',

        description:
            "The page you're looking for doesn't exist or may have been moved.",

        action: 'Go to dashboard',
    },
} as const

