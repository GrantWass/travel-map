import { Compass, Notebook, Plus, Sparkles, Bookmark, type LucideIcon } from "lucide-react";

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  targetSelector?: string;
  Icon: LucideIcon;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: "welcome",
    title: "Find your next trip",
    description: "Start with a place on the map, save what catches your eye, and turn those ideas into a trip.",
    Icon: Sparkles,
  },
  {
    id: "explore",
    title: "Explore trips on the map",
    description: "Open a pin for trip photos, stays, and activities. Search by place or activity, or filter the map to see your friends’ trips.",
    targetSelector: '[data-spotlight="explore"]',
    Icon: Compass,
  },
  {
    id: "add-trip",
    title: "Log your own trip",
    description: "Tap + to add a trip with dates, photos, stays, and activities. Choose who can see it and add collaborators who can edit it with you.",
    targetSelector: '[data-spotlight="add-trip"]',
    Icon: Plus,
  },
  {
    id: "save-places",
    title: "Save places you want to visit",
    description: "Open a stay or activity from a trip on the map and tap Save to Plans. Find your saved places in Plans when you’re ready to use them.",
    Icon: Bookmark,
  },
  {
    id: "plans",
    title: "Build your next trip in Plans",
    description: "Open Plans and choose New plan. Add saved places, travel, and dates to build a day-by-day itinerary. You can share the plan or invite someone to edit it with you.",
    targetSelector: '[data-spotlight="plans"]',
    Icon: Notebook,
  },
];
