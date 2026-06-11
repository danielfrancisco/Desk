import { useSettings } from "../settings.jsx";

// School/college logo (uploaded by an admin) next to the app name.
// Without an uploaded icon it's just "Desk", like before.
export default function Brand() {
  const { branding } = useSettings();
  return (
    <>
      {branding.icon && (
        <img
          src={branding.icon}
          alt=""
          style={{
            height: "1.25em",
            verticalAlign: "-0.25em",
            marginRight: "0.4em",
            borderRadius: 4,
          }}
        />
      )}
      Desk
    </>
  );
}
