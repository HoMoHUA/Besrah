// Shapes of Snapp's answers as read live on 2026-12-07 (see docs/providers/SNAPP-PASSENGER-API-2026-12.md); every value
// here is made up: no names, addresses or coordinates from the owner's account.
export const MAP_SEARCH = {
  predictions: [
    { place_id: '::1', name: 'بیمارستان نمونه', structured_formatting: { main_text: 'بیمارستان نمونه', secondary_text: 'مشهد، محله نمونه، نزدیک بولوار الف' },
      type: 'amenity:hospital', location: { latitude: '36.2885', longitude: '59.5904' }, distance: 1675, index_name: 'super_popular',
      gateways: [{ location: { latitude: 36.29044, longitude: 59.59611 }, name: 'درِ شرقی' }, { location: { latitude: 36.29016, longitude: 59.59570 }, name: 'درِ شمالی' }] },
    { place_id: '::2', name: 'غلط‌یاب', type: 'smapp:autocorrection', location: { latitude: '36.3', longitude: '59.6' } },
    { place_id: '::3', name: 'ایستگاه نمونه', structured_formatting: { main_text: 'ایستگاه نمونه', secondary_text: '' }, description: 'مشهد، خیابان ب',
      type: 'amenity:bus_station', location: { latitude: '36.2902', longitude: '59.5917' }, distance: '210', gateways: null },
    { place_id: '::4', name: 'بیرون از ایران', type: 'amenity:cafe', location: { latitude: '48.85', longitude: '2.35' } },
    { place_id: '::5', name: 'کوچهٔ نمونه', type: 'highway:residential', location: { latitude: '36.28', longitude: '59.56' } },
  ],
  total_count: 5, status: 'OK',
};
export const SAVED_PLACES = { status: 200, data: { places: [
  { id: 1, name: 'خونه', location: { lat: 36.31, lng: 59.55, formatted_address: 'مشهد، خیابان نمونه' }, detailed_address: '', order: 1, map_url: '' },
  { id: 2, name: 'مترو', location: { lat: 36.3, lng: 59.6, formatted_address: '' }, detailed_address: 'ورودی شمالی', order: 2, map_url: '' },
  { id: 3, name: '', location: { lat: 36.3, lng: 59.6 } },
] } };
export const HEADSUP = { status: 200, data: { display_type: 'PROGRESS', progress_display: { title: 'راننده ۷ دقیقهٔ پیش به سمت مبدأ آمده است',
  content: 'تقریباً ۸ دقیقهٔ دیگر راننده در مبدأ است.', progress: 10 }, actions: [{ id: 'CHANGE_DESTINATION', title: 'ویرایش مقصد', content: '' }], buttons: {} } };
export const DRIVER = { status: 200, data: { driver_info: { first_name: 'نام', last_name: 'نمونه', photo_url: 'https://example.invalid/p.jpg', rating: 4.56,
  age: '۳ سال و ۱۲ ماه', finish_rides: 'کمتر از ۱۰۰ سفر', driver_badge: { title: 'مدال‌های افتخار', badges: [{ id: 'x', title: 'ماشین تمیز', icon_url: '' }] } } } };
