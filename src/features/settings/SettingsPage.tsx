import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { useLocale, switchLocale, isValidLocale } from "@/lib/navigation";
import { Save, Image, Trash2, Sun, Moon, Monitor, Globe, Upload, Users, ShoppingCart, AlertTriangle, Printer, LayoutDashboard } from "lucide-react";
import { toast } from "@/stores/useToastStore";
import { useAuthStore } from "@/stores/useAuthStore";
import { UserManagement } from "./components/UserManagement";
import { BackupSection } from "./components/BackupSection";
import { PosComplianceSection } from "./components/PosComplianceSection";
import { SecuritySection } from "./components/SecuritySection";
import { ProbookInvoicesSection } from "./components/ProbookInvoicesSection";
import { ReferralSection } from "./components/ReferralSection";
import { PrinterManagement } from "./components/PrinterManagement";
import { DashboardCustomization } from "./components/DashboardCustomization";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormActionBar,
  Input,
  Textarea,
  Select,
} from "@/components/ui";
import {
  useCompanySettings,
  useUpdateCompanySettings,
  useUpdateAppSettings,
  useUploadLogo,
  useLogoBase64,
  useDeleteLogo,
} from "./hooks/useSettings";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTheme, type AppTheme } from "@/components/providers/ThemeContext";
import { useEffect, useRef, useState } from "react";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { UnsavedChangesDialog } from "@/components/UnsavedChangesDialog";
import {
  DEFAULT_FISCAL_PROFILE,
  FISCAL_PROFILE_IDS,
  getFiscalProfile,
  isFiscalProfileId,
  vatRateOptions,
} from "@/lib/fiscal-profiles";
import { CURRENCY_OPTIONS, DEFAULT_CURRENCY } from "@/lib/currencies";
import { LEGAL_FORMS, companyComplianceIssues } from "@/lib/legal-mentions";
import { useFeature, FEATURE_KEYS } from "@/hooks/useEntitlements";
import { usePaymentMethodOptions } from "@/hooks/usePaymentMethodOptions";
import { PAYMENT_METHODS, toPaymentMethod } from "@/lib/payment-methods";

const FALLBACK_CURRENCY = DEFAULT_CURRENCY;

const createSettingsSchema = (t: (key: string) => string) => z.object({
  company_name: z.string().min(1, t("validation.companyNameRequired")),
  address: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  postal_code: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  // Must tolerate "": signup's email field is optional, and the form seeds
  // `settings.email ?? ""`. A bare .email() rejects "", which silently blocked
  // saving EVERY other company setting for tenants without an email.
  // Mirrors `optionalEmail` in src/lib/validations.ts.
  email: z
    .string()
    .nullable()
    .optional()
    .refine((val) => !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: t("validation.emailInvalid"),
    }),
  website: z.string().nullable().optional(),
  // Company identifiers: one storage, labelled per the fiscal regime below.
  siret: z.string().nullable().optional(),
  vat_number: z.string().nullable().optional(),
  nis: z.string().nullable().optional(),
  art: z.string().nullable().optional(),
  fiscal_profile: z.enum(FISCAL_PROFILE_IDS),
  default_tax_rate: z.coerce.number().min(0).max(100),
  default_payment_terms: z.coerce.number().min(0),
  default_payment_method: z.enum(PAYMENT_METHODS),
  invoice_prefix: z.string().min(1, t("validation.invoicePrefixRequired")),
  quote_prefix: z.string().min(1, t("validation.quotePrefixRequired")),
  delivery_note_prefix: z.string().min(1, t("validation.deliveryNotePrefixRequired")).nullable().optional(),
  next_invoice_number: z.coerce.number().int().min(1, t("validation.nextNumberMin")),
  next_quote_number: z.coerce.number().int().min(1, t("validation.nextNumberMin")),
  next_delivery_note_number: z.coerce.number().int().min(1, t("validation.nextNumberMin")),
  legal_mentions: z.string().nullable().optional(),
  bank_details: z.string().nullable().optional(),
  currency: z.string().optional().nullable(),
  // Point of Sale
  pos_ticket_prefix: z.string().nullable().optional(),
  pos_auto_print_receipt: z.boolean(),
  pos_show_stock_warning: z.boolean(),
  pos_low_stock_threshold: z.coerce.number().int().min(0, t("validation.lowStockThresholdMin")),
  // Taxes: stamp duty (droit de timbre)
  stamp_duty_enabled: z.boolean(),
  stamp_duty_rate: z.coerce.number().min(0).max(100),
  stamp_duty_threshold: z.coerce.number().min(0),
  print_bundle_detail: z.boolean(),
  // Legal identity and invoice mentions (src/lib/legal-mentions.ts)
  legal_form: z.string().nullable().optional(),
  share_capital: z.coerce.number().min(0),
  activity: z.string().nullable().optional(),
  vat_franchise: z.boolean(),
  late_penalty_rate: z.string().nullable().optional(),
  early_payment_discount: z.string().nullable().optional(),
  vat_on_debits: z.boolean(),
  reminder_steps: z.string().regex(/^\s*\d{1,3}(\s*[,;]\s*\d{1,3})*\s*$/, t("reminders.stepsInvalid")),
  auto_send_reminders: z.boolean(),
});

type SettingsFormData = z.output<ReturnType<typeof createSettingsSchema>>;

const currencyOptions = CURRENCY_OPTIONS;

export function SettingsPage() {
  const { t } = useTranslation("settings");
  const bundles = useFeature(FEATURE_KEYS.BUNDLES);
  const { t: tCommon } = useTranslation("common");
  const settingsSchema = createSettingsSchema(t);
  const { data: settings, isLoading } = useCompanySettings();
  const { isDemoMode, showSubscribePrompt } = useDemoMode();
  const { data: logoBase64 } = useLogoBase64();
  const updateSettings = useUpdateCompanySettings();
  const uploadLogo = useUploadLogo();
  const deleteLogo = useDeleteLogo();
  const updateAppSettings = useUpdateAppSettings();
  const [saveSuccess, setSaveSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Theme and language settings
  const { language, setCurrency } = useSettingsStore();
  const { theme, setTheme } = useTheme();
  const { currentUser } = useAuthStore();
  const locale = useLocale();

  const handleLanguageChange = async (newLang: string) => {
    if (!isDemoMode) {
      await updateAppSettings.mutateAsync({ appLanguage: newLang, appTheme: theme });
    }
    // Navigate to the same page under the new locale
    const resolvedLang = newLang === 'system'
      ? (typeof navigator !== 'undefined' ? navigator.language.split('-')[0] : 'en')
      : newLang;
    // Reloaded even when the locale stays: "system" may resolve to it.
    switchLocale(isValidLocale(resolvedLang) ? resolvedLang : 'en');
  };

  const handleThemeChange = async (newTheme: AppTheme) => {
    setTheme(newTheme);
    if (!isDemoMode) {
      await updateAppSettings.mutateAsync({ appLanguage: language, appTheme: newTheme });
    }
  };

  const handleUploadLogo = () => {
    fileInputRef.current?.click();
  };

  const handleLogoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await uploadLogo.mutateAsync(file);
    } catch {
      toast.error(t("messages.logoUploadFailed"));
    }
    // Reset input so the same file can be selected again
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDeleteLogo = async () => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    if (confirm(t("messages.deleteLogoConfirm"))) {
      await deleteLogo.mutateAsync();
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<SettingsFormData>({
    resolver: zodResolver(settingsSchema) as Resolver<SettingsFormData>,
    defaultValues: {
      company_name: "",
      address: "",
      city: "",
      postal_code: "",
      country: "",
      phone: "",
      email: "",
      website: "",
      siret: "",
      vat_number: "",
      nis: "",
      art: "",
      fiscal_profile: DEFAULT_FISCAL_PROFILE,
      default_tax_rate: 0,
      default_payment_terms: 30,
      default_payment_method: "especes",
      invoice_prefix: "INV-",
      quote_prefix: "QT-",
      delivery_note_prefix: "DN-",
      next_invoice_number: 1,
      next_quote_number: 1,
      next_delivery_note_number: 1,
      legal_mentions: "",
      bank_details: "",
      currency: FALLBACK_CURRENCY,
      pos_ticket_prefix: "TK-",
      pos_auto_print_receipt: true,
      pos_show_stock_warning: true,
      pos_low_stock_threshold: 5,
      stamp_duty_enabled: false,
      stamp_duty_rate: 1,
      stamp_duty_threshold: 0,
      print_bundle_detail: true,
      legal_form: "",
      share_capital: 0,
      activity: "",
      vat_franchise: false,
      late_penalty_rate: "",
      early_payment_discount: "",
      vat_on_debits: false,
      reminder_steps: "1,15,30",
      auto_send_reminders: false,
    },
  });

  // Five cards share one Save at the bottom: leaving with any of them edited
  // asks first.
  const blocker = useUnsavedChangesGuard(isDirty);

  // The regime picked in the form (not the saved one) drives the VAT scale, the
  // identifier inputs and the stamp-duty section, so switching it previews the
  // change before saving.
  // useWatch (not watch()) keeps this a real subscription: watch() returns a
  // function React Compiler cannot memoize, which opts the whole page out.
  const selectedProfileId = useWatch({ control, name: "fiscal_profile" });
  const activeProfile = getFiscalProfile(selectedProfileId);
  const taxRateOptions = vatRateOptions(selectedProfileId, settings?.default_tax_rate);
  const paymentMethodOptions = usePaymentMethodOptions();
  const fiscalProfileOptions = FISCAL_PROFILE_IDS.map((id) => ({
    value: id,
    label: tCommon(`fiscalProfiles.${id}`),
  }));
  const legalFormOptions = [
    { value: "", label: tCommon("legalForms.none") },
    ...LEGAL_FORMS[activeProfile.id].map((code) => ({
      value: code,
      label: tCommon(`legalForms.${code}`),
    })),
  ];
  // What the saved settings still lack for an invoice to carry every mention
  // the regime requires, checked against what is saved, since that is what
  // the next invoice will print.
  const complianceIssues = settings ? companyComplianceIssues(settings) : [];

  useEffect(() => {
    if (settings && !isDirty) {
      reset({
        company_name: settings.company_name,
        address: settings.address ?? "",
        city: settings.city ?? "",
        postal_code: settings.postal_code ?? "",
        country: settings.country ?? "",
        phone: settings.phone ?? "",
        email: settings.email ?? "",
        website: settings.website ?? "",
        siret: settings.siret ?? "",
        vat_number: settings.vat_number ?? "",
        nis: settings.nis ?? "",
        art: settings.art ?? "",
        fiscal_profile: isFiscalProfileId(settings.fiscal_profile)
          ? settings.fiscal_profile
          : DEFAULT_FISCAL_PROFILE,
        default_tax_rate: settings.default_tax_rate,
        default_payment_terms: settings.default_payment_terms,
        // An unknown stored value falls back to cash rather than failing the form.
        default_payment_method: toPaymentMethod(settings.default_payment_method) ?? "especes",
        invoice_prefix: settings.invoice_prefix,
        quote_prefix: settings.quote_prefix,
        delivery_note_prefix: settings.delivery_note_prefix ?? "DN-",
        next_invoice_number: settings.next_invoice_number ?? 1,
        next_quote_number: settings.next_quote_number ?? 1,
        next_delivery_note_number: settings.next_delivery_note_number ?? 1,
        legal_mentions: settings.legal_mentions ?? "",
        bank_details: settings.bank_details ?? "",
        currency: settings.currency ?? FALLBACK_CURRENCY,
        pos_ticket_prefix: settings.pos_ticket_prefix ?? "TK-",
        pos_auto_print_receipt: settings.pos_auto_print_receipt ?? true,
        pos_show_stock_warning: settings.pos_show_stock_warning ?? true,
        pos_low_stock_threshold: settings.pos_low_stock_threshold ?? 5,
        stamp_duty_enabled: settings.stamp_duty_enabled ?? false,
        stamp_duty_rate: settings.stamp_duty_rate ?? 1,
        stamp_duty_threshold: settings.stamp_duty_threshold ?? 0,
        print_bundle_detail: settings.print_bundle_detail ?? true,
        legal_form: settings.legal_form ?? "",
        share_capital: settings.share_capital ?? 0,
        activity: settings.activity ?? "",
        vat_franchise: settings.vat_franchise ?? false,
        late_penalty_rate: settings.late_penalty_rate ?? "",
        early_payment_discount: settings.early_payment_discount ?? "",
        vat_on_debits: settings.vat_on_debits ?? false,
        reminder_steps: settings.reminder_steps ?? "1,15,30",
        auto_send_reminders: settings.auto_send_reminders ?? false,
      });
    }
    // Only when the form holds nothing of the user's: every refetch of the
    // settings — uploading the logo invalidates them, so does regaining window
    // focus — used to run this and overwrite whatever was being typed. Filling
    // in the address and then choosing a logo lost the address.
  }, [settings, isDirty, reset]);

  const onSubmit = async (data: SettingsFormData) => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    await updateSettings.mutateAsync(data);
    // What was just saved is the new baseline, so the form stops reading as
    // dirty and can be re-seeded from the server again.
    reset(data);
    if (data.currency) {
      setCurrency(data.currency);
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3000);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  return (
    // A settings form is read field by field, not scanned like a table: on a
    // 1920 px screen full-width inputs put the label a metre from the value.
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">{t("title")}</h1>
        <p className="text-gray-500 dark:text-gray-400">{t("subtitle")}</p>
      </div>

      {/* User Management (Admin only) */}
      {currentUser?.role === 'admin' && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-5 w-5" />
              {t("userManagement.title", { ns: "auth" })}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <UserManagement />
          </CardContent>
        </Card>
      )}

      {/* Appearance Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-5 w-5" />
            {t("appearance.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Language Selection */}
          <div>
            <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
              {t("appearance.language")}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { value: 'fr', label: 'Fran\u00E7ais', flag: (
                  <svg className="h-5 w-5 rounded-sm" viewBox="0 0 640 480">
                    <rect width="213.3" height="480" fill="#002654"/>
                    <rect x="213.3" width="213.4" height="480" fill="#fff"/>
                    <rect x="426.7" width="213.3" height="480" fill="#ce1126"/>
                  </svg>
                )},
                { value: 'en', label: 'English', flag: (
                  <svg className="h-5 w-5 rounded-sm" viewBox="0 0 640 480">
                    <rect width="640" height="480" fill="#012169"/>
                    <path d="m75 0 244 181L562 0h78v62L400 241l240 178v61h-80L320 301 81 480H0v-60l239-178L0 64V0h75z" fill="#fff"/>
                    <path d="m424 281 216 159v40L369 281h55zm-184 20 6 35L54 480H0l240-179zM640 0v3L391 191l2-44L590 0h50zM0 0l239 176h-60L0 42V0z" fill="#C8102E"/>
                    <path d="M241 0v480h160V0H241zM0 160v160h640V160H0z" fill="#fff"/>
                    <path d="M0 193v96h640v-96H0zM273 0v480h96V0h-96z" fill="#C8102E"/>
                  </svg>
                )},
                { value: 'ar', label: '\u0627\u0644\u0639\u0631\u0628\u064A\u0629', flag: (
                  <svg className="h-5 w-5 rounded-sm" viewBox="0 0 640 480">
                    <rect width="640" height="480" fill="#006c35"/>
                    <path d="M170 195h300v90H170z" fill="#fff"/>
                    <text x="320" y="270" textAnchor="middle" fill="#fff" fontSize="48" fontFamily="serif">\u0644\u0627 \u0625\u0644\u0647 \u0625\u0644\u0627 \u0627\u0644\u0644\u0647</text>
                  </svg>
                )},
              ].map((lang) => (
                <button
                  key={lang.value}
                  type="button"
                  onClick={() => handleLanguageChange(lang.value)}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-4 py-3 rounded-lg border-2 text-center transition-colors ${
                    locale === lang.value
                      ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 text-gray-700 dark:text-gray-300'
                  }`}
                >
                  <span className="shrink-0">{lang.flag}</span>
                  <span className="text-sm font-medium">{lang.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Theme Selection */}
          <div>
            <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
              {t("appearance.theme")}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { value: 'system' as AppTheme, label: t("appearance.systemTheme"), icon: Monitor },
                { value: 'light' as AppTheme, label: t("appearance.lightTheme"), icon: Sun },
                { value: 'dark' as AppTheme, label: t("appearance.darkTheme"), icon: Moon },
              ].map((themeOption) => (
                <button
                  key={themeOption.value}
                  type="button"
                  onClick={() => handleThemeChange(themeOption.value)}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-2 sm:px-4 py-3 rounded-lg border-2 text-center transition-colors ${
                    theme === themeOption.value
                      ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 text-gray-700 dark:text-gray-300'
                  }`}
                >
                  <themeOption.icon className="h-5 w-5" />
                  <span className="text-sm font-medium">{themeOption.label}</span>
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("branding.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <div className="shrink-0 w-24 h-24 sm:w-32 sm:h-32 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg flex items-center justify-center bg-gray-50 dark:bg-gray-800 overflow-hidden">
              {logoBase64 ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={logoBase64}
                  alt={t("branding.logoAlt")}
                  className="w-full h-full object-contain"
                />
              ) : (
                // eslint-disable-next-line jsx-a11y/alt-text -- Lucide icon, not an HTML img
                <Image className="h-12 w-12 text-gray-400" />
              )}
            </div>
            <div className="space-y-3">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t("branding.logoDescription")}
                <br />
                {t("branding.acceptedFormats")}
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  onChange={handleLogoFileSelected}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleUploadLogo}
                  isLoading={uploadLogo.isPending}
                >
                  <Upload className="h-4 w-4 me-2" />
                  {logoBase64 ? t("branding.changeLogo") : t("branding.uploadLogo")}
                </Button>
                {logoBase64 && (
                  <Button
                    type="button"
                    variant="danger"
                    onClick={handleDeleteLogo}
                    isLoading={deleteLogo.isPending}
                  >
                    <Trash2 className="h-4 w-4 me-2" />
                    {t("branding.delete")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("company.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input
                label={t("company.nameRequired")}
                autoComplete="organization"
                {...register("company_name")}
                error={errors.company_name?.message}
              />
              <Input
                label={t("company.email")}
                type="email"
                autoComplete="email"
                {...register("email")}
                error={errors.email?.message}
              />
              <Input
                label={t("company.phone")}
                autoComplete="tel"
                {...register("phone")}
                error={errors.phone?.message}
              />
              <Input
                label={t("company.website")}
                autoComplete="url"
                {...register("website")}
                error={errors.website?.message}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("company.addressTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              label={t("company.address")}
              autoComplete="street-address"
              {...register("address")}
              error={errors.address?.message}
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label={t("company.postalCode")}
                autoComplete="postal-code"
                {...register("postal_code")}
                error={errors.postal_code?.message}
              />
              <Input
                label={t("company.city")}
                autoComplete="address-level2"
                {...register("city")}
                error={errors.city?.message}
              />
              <Input
                label={t("company.country")}
                autoComplete="country-name"
                {...register("country")}
                error={errors.country?.message}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("legal.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Select
                label={tCommon("fiscalProfiles.label")}
                options={fiscalProfileOptions}
                {...register("fiscal_profile")}
                error={errors.fiscal_profile?.message}
              />
            </div>
            <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">
              {tCommon("fiscalProfiles.hint")}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeProfile.identifiers.map((field) => (
                <Input
                  key={field.key}
                  label={tCommon(field.labelKey)}
                  {...register(field.key)}
                  error={errors[field.key]?.message}
                />
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Select
                // Remounted per regime: the forms on offer differ.
                key={`legal-form-${activeProfile.id}`}
                label={t("legal.legalForm")}
                options={legalFormOptions}
                {...register("legal_form")}
                error={errors.legal_form?.message}
              />
              <Input
                label={t("legal.shareCapital")}
                type="number"
                step="0.01"
                min="0"
                {...register("share_capital")}
                error={errors.share_capital?.message}
              />
              <Input
                label={t("legal.activity")}
                placeholder={t("legal.activityPlaceholder")}
                {...register("activity")}
                error={errors.activity?.message}
              />
            </div>
            {activeProfile.id === "FR" && (
              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                <label className="flex items-center gap-3 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                    {...register("vat_franchise")}
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{t("legal.vatFranchise")}</span>
                </label>
                <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("legal.vatFranchiseHint")}</p>
                <label className="flex items-center gap-3 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                    {...register("vat_on_debits")}
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{t("legal.vatOnDebits")}</span>
                </label>
                <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("legal.vatOnDebitsHint")}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Input
                    label={t("legal.latePenaltyRate")}
                    placeholder={t("legal.latePenaltyRatePlaceholder")}
                    {...register("late_penalty_rate")}
                    error={errors.late_penalty_rate?.message}
                  />
                  <Input
                    label={t("legal.earlyPaymentDiscount")}
                    placeholder={t("legal.earlyPaymentDiscountPlaceholder")}
                    {...register("early_payment_discount")}
                    error={errors.early_payment_discount?.message}
                  />
                </div>
                <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{t("legal.b2bHint")}</p>
              </div>
            )}
            <div
              role="status"
              className={
                complianceIssues.length === 0
                  ? "rounded-lg border border-success-200 bg-success-50 p-3 text-sm text-success-800 dark:border-success-800 dark:bg-success-950 dark:text-success-200"
                  : "rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800 dark:border-warning-800 dark:bg-warning-950 dark:text-warning-200"
              }
            >
              <p className="font-medium">{t("legalCompliance.title")}</p>
              {complianceIssues.length === 0 ? (
                <p className="mt-1">{t("legalCompliance.ok")}</p>
              ) : (
                <>
                  <p className="mt-1">{t("legalCompliance.missing")}</p>
                  <ul className="mt-1 list-disc ps-5">
                    {complianceIssues.map((issue) => (
                      <li key={issue.key}>{t(`legalCompliance.issues.${issue.key}`)}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div>
              <Textarea
                label={t("legal.legalMentions")}
                placeholder={t("legal.legalMentionsPlaceholder")}
                {...register("legal_mentions")}
                error={errors.legal_mentions?.message}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("legal.legalMentionsHint")}</p>
            </div>
            <Textarea
              label={t("legal.bankDetails")}
              placeholder={t("legal.bankDetailsPlaceholder")}
              {...register("bank_details")}
              error={errors.bank_details?.message}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("billing.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Select
                label={t("billing.currency")}
                options={currencyOptions}
                {...register("currency")}
              />
              <Select
                label={t("billing.defaultVatRate")}
                options={taxRateOptions}
                key={activeProfile.id}
                {...register("default_tax_rate")}
                error={errors.default_tax_rate?.message}
              />
              <Input
                label={t("billing.defaultPaymentTerms")}
                type="number"
                {...register("default_payment_terms")}
                error={errors.default_payment_terms?.message}
              />
              <div>
                <Select
                  label={t("billing.defaultPaymentMethod")}
                  options={paymentMethodOptions}
                  {...register("default_payment_method")}
                />
                <p className="mt-1 text-xs text-(--color-text-secondary)">{t("billing.defaultPaymentMethodHint")}</p>
              </div>
              <Input
                label={t("billing.invoicePrefix")}
                {...register("invoice_prefix")}
                error={errors.invoice_prefix?.message}
              />
              <Input
                label={t("billing.quotePrefix")}
                {...register("quote_prefix")}
                error={errors.quote_prefix?.message}
              />
              <Input
                label={t("billing.deliveryNotePrefix")}
                {...register("delivery_note_prefix")}
                error={errors.delivery_note_prefix?.message}
              />
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("numbering.title")}
              </h3>
              <div className="mt-2 flex items-start gap-2 rounded-md bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  {t("numbering.warning")}
                </p>
              </div>
              <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                <Input
                  label={t("numbering.nextInvoiceNumber")}
                  type="number"
                  min={1}
                  {...register("next_invoice_number")}
                  error={errors.next_invoice_number?.message}
                />
                <Input
                  label={t("numbering.nextQuoteNumber")}
                  type="number"
                  min={1}
                  {...register("next_quote_number")}
                  error={errors.next_quote_number?.message}
                />
                <Input
                  label={t("numbering.nextDeliveryNoteNumber")}
                  type="number"
                  min={1}
                  {...register("next_delivery_note_number")}
                  error={errors.next_delivery_note_number?.message}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("reminders.title")}
              </h3>
              <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input
                  label={t("reminders.steps")}
                  placeholder="1, 15, 30"
                  {...register("reminder_steps")}
                  error={errors.reminder_steps?.message}
                />
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("reminders.stepsHint")}</p>
              <label className="mt-2 flex items-center gap-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                  {...register("auto_send_reminders")}
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">{t("reminders.autoSend")}</span>
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t("reminders.autoSendHint")}</p>
            </div>

            {bundles.included && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("documents.title")}
              </h3>
              <label className="mt-2 flex items-center gap-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                  {...register("print_bundle_detail")}
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">
                  {t("documents.printBundleDetail")}
                </span>
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t("documents.printBundleDetailHint")}
              </p>
            </div>
            )}

            {activeProfile.hasStampDuty && (
            <div className="pt-2 border-t border-gray-200 dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("taxes.title")}
              </h3>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {t("taxes.description")}
              </p>
              <label className="mt-2 flex items-center gap-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                  {...register("stamp_duty_enabled")}
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">
                  {t("taxes.stampDutyEnabled")}
                </span>
              </label>
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input
                  label={t("taxes.stampDutyThreshold")}
                  type="number"
                  step="0.01"
                  min={0}
                  {...register("stamp_duty_threshold")}
                  error={errors.stamp_duty_threshold?.message}
                />
              </div>
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                {t("taxes.stampDutyScaleNote")}
              </p>
            </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5" />
              {t("pos.title")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Input
                label={t("pos.ticketPrefix")}
                {...register("pos_ticket_prefix")}
                error={errors.pos_ticket_prefix?.message}
              />
              <Input
                label={t("pos.lowStockThreshold")}
                type="number"
                min={0}
                {...register("pos_low_stock_threshold")}
                error={errors.pos_low_stock_threshold?.message}
              />
            </div>
            <label className="flex items-center gap-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                {...register("pos_auto_print_receipt")}
              />
              <span className="text-sm text-gray-700 dark:text-gray-300">
                {t("pos.autoPrintReceipt")}
              </span>
            </label>
            <label className="flex items-center gap-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
                {...register("pos_show_stock_warning")}
              />
              <span className="text-sm text-gray-700 dark:text-gray-300">
                {t("pos.showStockWarning")}
              </span>
            </label>
          </CardContent>
        </Card>

        {/* The Save of all five cards above, so it stays in reach from any of them. */}
        <FormActionBar
          status={
            saveSuccess ? (
              <span className="text-green-600 dark:text-green-400">{t("messages.saveSuccess")}</span>
            ) : isDirty ? (
              <span className="text-(--color-text-secondary)">{tCommon("messages.unsavedChanges")}</span>
            ) : null
          }
        >
          <Button type="submit" isLoading={updateSettings.isPending} disabled={!isDirty} className="flex-1 sm:flex-none">
            <Save className="h-4 w-4 me-2" />
            {t("buttons.save")}
          </Button>
        </FormActionBar>
      </form>
      <UnsavedChangesDialog isBlocked={blocker.isBlocked} onProceed={blocker.proceed} onReset={blocker.reset} />

      {/* POS Printer Management */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5" />
            {t("printers.title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PrinterManagement />
        </CardContent>
      </Card>

      {/* Dashboard Customization */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LayoutDashboard className="h-5 w-5" />
            {t("dashboardCustomization.title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DashboardCustomization />
        </CardContent>
      </Card>

      {/* Secured cash journal: chain, closures, archives, attestation */}
      {currentUser?.role === 'admin' && <PosComplianceSection />}

      {/* Probook's own invoices for the subscription (admins hold it) */}
      {currentUser?.role === 'admin' && <ProbookInvoicesSection />}

      {/* Referral link, while Probook's programme is on */}
      {currentUser?.role === 'admin' && <ReferralSection />}

      {/* Security: 2FA & Sessions */}
      <SecuritySection totpEnabled={false} />

      {/* Backup & Restore (Admin only) */}
      {currentUser?.role === 'admin' && <BackupSection />}
    </div>
  );
}
