import "./globals.css";

export const metadata = {
  title: "CoolerCheck · ข้อ 10 (CWN ID24)",
  description: "ระบบจะนับขวดเครื่องดื่ม 3 ยี่ห้อ (Cola / Fanta / Sprite) และตรวจสต็อกอัตโนมัติ",
};

export default function RootLayout({ children }) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
