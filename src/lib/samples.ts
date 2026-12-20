export interface SampleScene {
  id: string;
  cameraId: string;
  title: string;
  location: string;
  filename: string;
  url: string;
  focus: string;
}

export const SAMPLE_SCENES: SampleScene[] = [
  {
    id: 'school-zone',
    cameraId: 'cam-school-01',
    title: 'Oak Elementary Crosswalk',
    location: 'Oak Ave & 4th St',
    filename: 'sample_school_zone_1797762954833.jpg',
    url: '/src/assets/images/sample_school_zone_1797762954833.jpg',
    focus: 'Pedestrian crosswalk, students, scooter, approaching sedan',
  },
  {
    id: 'intersection-riders',
    cameraId: 'cam-inter-02',
    title: 'Central Junction Riders',
    location: 'Market Blvd & Main St',
    filename: 'sample_intersection_riders_1797762952618.jpg',
    url: '/src/assets/images/sample_intersection_riders_1797762952618.jpg',
    focus: 'Two-wheelers, helmet compliance, transit bus & pedestrians',
  },
  {
    id: 'road-hazards',
    cameraId: 'cam-hazard-03',
    title: 'Station Road East',
    location: 'Station Rd Sector 2',
    filename: 'sample_road_hazards_1797762954354.jpg',
    url: '/src/assets/images/sample_road_hazards_1797762954354.jpg',
    focus: 'Deep pothole, standing waterlogging, lane cones & debris',
  },
  {
    id: 'arterial-traffic',
    cameraId: 'cam-arterial-04',
    title: 'North Arterial Corridor',
    location: 'Ring Rd Express Overpass',
    filename: 'sample_highway_traffic_1797762954771.jpg',
    url: '/src/assets/images/sample_highway_traffic_1797762954771.jpg',
    focus: 'Multi-lane flow, truck/bus mix, wrong-side scooter check',
  },
];

export const OPERATOR_AVATAR_URL = '/src/assets/images/avatar_safety_director_1797762956078.jpg';
