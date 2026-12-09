/* Written by scripts/brand.mjs — do not edit by hand. */
import type { Brand } from './brand'

const brand: Brand = {
  "id": "locktest",
  "appName": "Lock Test School",
  "appNameAr": "نظام مدرسة النور",
  "color": "#1f5ceb",
  "palette": {
    "50": "#f1f6ff",
    "100": "#dfeaff",
    "200": "#c3d7ff",
    "300": "#9abcff",
    "400": "#6799ff",
    "500": "#3f7afe",
    "600": "#255fe3",
    "700": "#194dc7",
    "800": "#1340aa",
    "900": "#113892",
    "950": "#041f64"
  },
  "foreground": "#ffffff",
  "school": {
    "name": "Al Noor International School",
    "name_ar": "مدرسة النور الدولية",
    "address": "Tripoli, Libya",
    "phone": "+218 91 234 5678",
    "email": "office@alnoor.example",
    "currency": "LYD",
    "country_code": "218",
    "language": "ar",
    "calendar_type": "gregorian",
    "numeral_system": "western",
    "grading_scale": "percentage"
  },
  "modules": {
    "grades": true,
    "exams": true,
    "fees": true,
    "timetable": true,
    "library": true,
    "transport": false,
    "announcements": true,
    "reports": true,
    "whatsapp": true
  },
  "notes": "Call 091 000 0000 to activate."
}

export default brand
