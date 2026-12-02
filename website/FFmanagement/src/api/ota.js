import axios from "@/utils/axios.config";

export const getOtaReleases = async (params = {}) => {
  const response = await axios.get("/admin/ota/releases", { params });
  return response?.data?.releases || response?.releases || [];
};

export const activateOtaRelease = async (releaseId) => {
  const response = await axios.patch(`/admin/ota/releases/${releaseId}/activate`);
  return response?.data?.release || response?.release;
};

export const rollbackOtaRelease = async (payload) => {
  const response = await axios.post("/admin/ota/rollback", payload);
  return response?.data?.release || response?.release;
};

export const deleteOtaRelease = async (releaseId) => {
  const response = await axios.delete(`/admin/ota/releases/${releaseId}`);
  return response?.data || response;
};
