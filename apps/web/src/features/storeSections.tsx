import React from 'react';
import {
  Activity, Baby, Bandage, Bone, BriefcaseMedical, Cable, Droplets, Eye, FlaskConical,
  HandHeart, HeartHandshake, HeartPulse, MonitorCheck, Pill, Scan, Scissors, Shield,
  ShieldPlus, Siren, Smile, Sparkles, Syringe, Waves, Wind,
} from 'lucide-react';

export type SectionIcon = React.ComponentType<{size?: number | string; strokeWidth?: number}>;

export type SectionIdentity = {
  tagline: string;
  description: string;
  highlights: [string, string, string];
  icon: SectionIcon;
  color: string;
};

// Stable, hand-written identity for every seeded category code. The fallback
// keeps unknown categories looking deliberate instead of broken.
const SECTION_IDENTITY: Record<string, SectionIdentity> = {
  DEV: {
    tagline: 'تقنية طبية تُشخّص بدقة وتخدم بثبات',
    description: 'أجهزة تشخيص ومراقبة وأجهزة سريرية من موردين معتمدين، مختارة لتتحمل العمل اليومي في العيادات والمستشفيات، مع دعم فني وضمان واضح.',
    highlights: ['ضمان ودعم فني', 'معايرة عند الطلب', 'تدريب على التشغيل'],
    icon: MonitorCheck,
    color: '#0ea5e9',
  },
  MED: {
    tagline: 'دواء أصلي ومصدر موثوق',
    description: 'أدوية ومستحضرات صيدلية أصلية بتواريخ صلاحية طويلة، تُخزَّن وتُشحن وفق شروط السلامة، مع توثيق المصدر وتتبع دفعات الصرف.',
    highlights: ['مصدر معتمد', 'سلسلة تبريد آمنة', 'توثيق وتتبع الدفعات'],
    icon: Pill,
    color: '#10b981',
  },
  EME: {
    tagline: 'جاهزية دائمة للحظات الحرجة',
    description: 'مستلزمات الإسعاف والإنعاش والطوارئ التي تحتاجها عربات الإنقاذ والفرق الميدانية، بتعبئة عملية وتواريخ صلاحية مناسبة للاستخدام الفوري.',
    highlights: ['جاهزية فورية', 'صلاحية طويلة', 'تعبئة ميدانية'],
    icon: Siren,
    color: '#ef4444',
  },
  DER: {
    tagline: 'عناية جلدية لطيفة وفعّالة',
    description: 'مستحضرات وعلاجات ومراهم للعناية بالجلد، مختارة بتركيبات لطيفة تناسب الاستخدام اليومي والعيادات، مع خيارات للبشرة الحساسة.',
    highlights: ['تركيبات لطيفة', 'منتجات أصلية', 'خيارات للبشرة الحساسة'],
    icon: Sparkles,
    color: '#ec4899',
  },
  IMG: {
    tagline: 'صور أوضح وقرارات أدق',
    description: 'مستلزمات التصوير الطبي والأشعة من أفلام ومواد تباين وملحقات، مصممة لتوافق أجهزة الأشعة الشائعة وتخزين آمن يحافظ على الجودة.',
    highlights: ['جودة صور عالية', 'توافق مع الأجهزة', 'تخزين آمن'],
    icon: Scan,
    color: '#8b5cf6',
  },
  STE: {
    tagline: 'تعقيم مثبت وأمان في كل دورة',
    description: 'محاليل ومعقمات وأكياس ومؤشرات تعقيم تغطي دورة التعقيم كاملة، بفعالية مثبتة وامتثال لمعايير مكافحة العدوى.',
    highlights: ['فعالية مثبتة', 'امتثال للمعايير', 'دورة تعقيم كاملة'],
    icon: ShieldPlus,
    color: '#06b6d4',
  },
  NUT: {
    tagline: 'تغذية متوازنة وأنابيب موثوقة',
    description: 'محاليل تغذية وأنابيب ومضخات للتغذية المعوية والوريدية، مع تركيبات متوازنة وأحجام تناسب مختلف بروتوكولات الرعاية.',
    highlights: ['تركيبات متوازنة', 'أنابيب طبية', 'دعم الاستخدام'],
    icon: Waves,
    color: '#84cc16',
  },
  RES: {
    tagline: 'تنفس أهدأ وأكسجين متاح',
    description: 'أجهزة تنفس وأكسجين وبخاخات وملحقات، مختارة لتدفق مستقر وسهولة صيانة، لخدمة المرضى في المنزل والمنشآت الصحية.',
    highlights: ['تدفق مستقر', 'قطع غيار متوفرة', 'صيانة ودعم'],
    icon: Wind,
    color: '#3b82f6',
  },
  INJ: {
    tagline: 'حقن وسوائل بجودة عقيمة',
    description: 'محاقن وأنابيب ومحاليل وريدية بأحجام متعددة، تُعبَّأ وتُشحن بعناية للحفاظ على التعقيم وسلامة الاستخدام.',
    highlights: ['عقيمة وجاهزة', 'أحجام متعددة', 'جودة موثقة'],
    icon: Syringe,
    color: '#f59e0b',
  },
  BLD: {
    tagline: 'سلسلة دم آمنة وقابلة للتتبع',
    description: 'أكياس دم وأنابيب واختبارات ومستلزمات بنوك الدم، مع تركيز على التوافق وسلسلة التبريد وتتبع كل وحدة من المصدر إلى الاستخدام.',
    highlights: ['توافق مدروس', 'سلسلة تبريد', 'تتبع كامل'],
    icon: Droplets,
    color: '#dc2626',
  },
  ORT: {
    tagline: 'دعامات تمنح الثبات والراحة',
    description: 'دعامات وأربطة ومستلزمات تأهيل بمقاسات ومواد طبية مريحة، تساعد على الثبات والحركة الآمنة خلال فترة التعافي.',
    highlights: ['مقاسات متعددة', 'مواد مريحة', 'ثبات وحركة آمنة'],
    icon: Bone,
    color: '#78716c',
  },
  WND: {
    tagline: 'عناية بالجروح بامتصاص عالٍ',
    description: 'ضمادات وشاش ومحاليل وأدوات تنظيف الجروح، بمواد عالية الامتصاص ولاصق آمن، ضمن تغليف معقم يحافظ على النظافة.',
    highlights: ['امتصاص عالٍ', 'لاصق آمن', 'تغليف معقم'],
    icon: Bandage,
    color: '#f97316',
  },
  COR: {
    tagline: 'قسطرة دقيقة وأحجام مناسبة',
    description: 'قسطرة وأنابيب طبية وملحقات بأحجام ومرونة مناسبة لمختلف الإجراءات، مع تغليف معقم وتوثيق واضح للمواصفات.',
    highlights: ['مرونة مناسبة', 'أحجام متعددة', 'تغليف معقم'],
    icon: Cable,
    color: '#14b8a6',
  },
  OBG: {
    tagline: 'رعاية نسائية بخصوصية واحترافية',
    description: 'مستلزمات النساء والتوليد من أدوات وفحوصات وملحقات، مختارة بعناية لتناسب خصوصية الرعاية واحتياجات الأطباء والمرضى.',
    highlights: ['خصوصية الرعاية', 'جودة معتمدة', 'أمان الاستخدام'],
    icon: HeartHandshake,
    color: '#d946ef',
  },
  PED: {
    tagline: 'لطيفة على الصغار، موثوقة للأطباء',
    description: 'مستلزمات طب الأطفال وحديثي الولادة من أدوات وملحقات وأحجام مخصصة، بمواد لطيفة وآمنة تلائم الاستخدام اليومي.',
    highlights: ['مواد لطيفة', 'آمنة للأطفال', 'مقاسات مناسبة'],
    icon: Baby,
    color: '#22c55e',
  },
  OPT: {
    tagline: 'دقة في الفحص وراحة للعين',
    description: 'مستلزمات طب العيون من أدوات فحص وقطرات وملحقات، مع تركيز على الدقة والتعقيم والراحة أثناء الفحص والعلاج.',
    highlights: ['دقة الفحص', 'تعقيم آمن', 'راحة للعين'],
    icon: Eye,
    color: '#6366f1',
  },
  CLI: {
    tagline: 'عيادة منظمة وجاهزة كل يوم',
    description: 'لوازم العيادات والمكاتب الطبية من أدوات وأثاث وملحقات تنظيم، تجعل مساحة العمل مرتبة وجاهزة لاستقبال المرضى.',
    highlights: ['تنظيم عملي', 'متانة الاستخدام', 'تصميم مناسب'],
    icon: BriefcaseMedical,
    color: '#64748b',
  },
  DEN: {
    tagline: 'أدوات أسنان دقيقة ومعقمة',
    description: 'أدوات ومواد ومستلزمات طب الأسنان، مختارة لدقتها وتوافقها مع بروتوكولات التعقيم في العيادات ومراكز الأسنان.',
    highlights: ['دقة عالية', 'تعقيم سهل', 'توافق مع العيادات'],
    icon: Smile,
    color: '#0d9488',
  },
  NUR: {
    tagline: 'عناية يومية تبدأ من التفاصيل',
    description: 'مستلزمات التمريض والعناية اليومية من أدوات وملحقات عملية، بجودة مناسبة للاستخدام المتكرر وسعر يدعم العمل الميداني.',
    highlights: ['استخدام عملي', 'قيمة اقتصادية', 'جودة يومية'],
    icon: HandHeart,
    color: '#a855f7',
  },
  SUR: {
    tagline: 'دقة جراحية واعتمادية كاملة',
    description: 'أدوات وخيوط ومستلزمات العمليات الجراحية، مصنعة بدقة ومغلفة بشكل معقم لتلائم متطلبات غرف العمليات.',
    highlights: ['دقة جراحية', 'تغليف معقم', 'اعتماد ومطابقة'],
    icon: Scissors,
    color: '#0891b2',
  },
  LAB: {
    tagline: 'نتائج مختبر يمكن الاعتماد عليها',
    description: 'أنابيب واختبارات ومستلزمات مختبرية بجودة تحافظ على دقة النتائج، مع خيارات تخزين تناسب حساسية العينات.',
    highlights: ['دقة النتائج', 'جودة المواد', 'تخزين مناسب'],
    icon: FlaskConical,
    color: '#7c3aed',
  },
  PPE: {
    tagline: 'حماية شخصية بمعايير واضحة',
    description: 'كمامات وقفازات وأرواب وواقيات، مختارة لتناسب معايير الوقاية والتهوية والراحة خلال ساعات العمل الطويلة.',
    highlights: ['حماية معتمدة', 'تهوية وراحة', 'مقاسات متعددة'],
    icon: Shield,
    color: '#eab308',
  },
};

const NAMES_EN: Record<string, string> = {
  DEV: 'Medical Devices',
  MED: 'Medicines & Pharmacy',
  EME: 'Emergency & First Aid',
  DER: 'Dermatology',
  IMG: 'Medical Imaging',
  STE: 'Sterilisation & Disinfection',
  NUT: 'Nutrition & Enteral Feeding',
  RES: 'Respiratory & Oxygen',
  INJ: 'Injections & IV Fluids',
  BLD: 'Blood & Blood Banks',
  ORT: 'Orthopaedics & Supports',
  WND: 'Wound Care & Dressings',
  COR: 'Catheters & Medical Tubing',
  OBG: 'Obstetrics & Gynaecology',
  PED: 'Paediatrics',
  OPT: 'Ophthalmology',
  CLI: 'Clinic & Office Supplies',
  DEN: 'Dental Supplies',
  NUR: 'Nursing & Daily Care',
  SUR: 'Surgical Supplies',
  LAB: 'Laboratory & Tests',
  PPE: 'Personal Protective Equipment',
};

const TAGLINES_EN: Record<string, string> = {
  DEV: 'Diagnose with precision, monitor with confidence',
  MED: 'Original medicine from a trusted source',
  EME: 'Always ready for the critical moment',
  DER: 'Gentle, effective skin care',
  IMG: 'Clearer images, sharper decisions',
  STE: 'Proven sterilisation, every cycle',
  NUT: 'Balanced nutrition and reliable tubes',
  RES: 'Calmer breathing, dependable oxygen',
  INJ: 'Sterile injections and IV fluids',
  BLD: 'A safe, traceable blood chain',
  ORT: 'Support that restores stability',
  WND: 'High-absorbency wound care',
  COR: 'Precise catheters in the right sizes',
  OBG: 'Private, professional women’s care',
  PED: 'Gentle on little ones, trusted by doctors',
  OPT: 'Precision in every eye exam',
  CLI: 'An organised clinic, ready every day',
  DEN: 'Precise, sterile dental tools',
  NUR: 'Daily care that starts with details',
  SUR: 'Surgical precision you can rely on',
  LAB: 'Lab results you can trust',
  PPE: 'Personal protection to clear standards',
};

const FALLBACK: SectionIdentity = {
  tagline: 'قسم طبي متخصص من MEDNOVA',
  description: 'مجموعة مختارة من المستلزمات الطبية المعتمدة، مع توصيل سريع ودعم متخصص لاختيار الأنسب لاحتياجك.',
  highlights: ['منتجات معتمدة', 'توصيل سريع', 'دعم متخصص'],
  icon: Activity,
  color: '#0ea5e9',
};

const PALETTE = ['#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#84cc16'];

export function categorySlug(category: any): string {
  return String(category?.code || category?.id || '').trim().toLowerCase();
}

export function findCategoryBySlug(categories: any[], slug: string): any | null {
  const key = String(slug || '').trim().toLowerCase();
  if (!key) return null;
  return (Array.isArray(categories) ? categories : []).find((category) => categorySlug(category) === key) || null;
}

export function sectionIdentity(category: any, index = 0): SectionIdentity {
  const code = String(category?.code || '').toUpperCase();
  const identity = SECTION_IDENTITY[code] || FALLBACK;
  if (SECTION_IDENTITY[code]) return identity;
  return {...identity, color: PALETTE[index % PALETTE.length]};
}

export function sectionColor(category: any, index = 0): string {
  return sectionIdentity(category, index).color;
}

export function sectionName(category: any, locale: string): string {
  if (locale === 'en') {
    const translated = NAMES_EN[String(category?.code || '').toUpperCase()];
    if (translated) return translated;
  }
  return String(category?.name || '');
}

export function sectionTagline(category: any, locale: string, index = 0): string {
  const identity = sectionIdentity(category, index);
  if (locale === 'en') return TAGLINES_EN[String(category?.code || '').toUpperCase()] || 'A specialised MEDNOVA medical section';
  return identity.tagline;
}

export {PALETTE as SECTION_PALETTE};
