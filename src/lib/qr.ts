import QRCode from "qrcode";

export async function generateQrDataUrl(content: string, width = 360): Promise<string> {
  return QRCode.toDataURL(content, {
    width,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#0B1120",
      light: "#FFFFFF",
    },
  });
}
