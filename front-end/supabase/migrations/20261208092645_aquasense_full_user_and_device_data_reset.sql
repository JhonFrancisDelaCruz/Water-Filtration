BEGIN;

-- Remove historical device policy versions before deleting the device.
DELETE FROM public.aquasense_device_policy_versions
WHERE device_id IN (SELECT id FROM public.devices);

-- Temporarily suspend only immutability/assignment guards that intentionally
-- prevent a registered Owner/device from being deleted. Restore them below.
DROP TRIGGER IF EXISTS aquasense_device_identity_no_delete ON public.devices;
DROP TRIGGER IF EXISTS aquasense_prevent_device_owner_change ON public.aquasense_device_owners;
DROP TRIGGER IF EXISTS aquasense_prevent_owner_assignment_change ON public.aquasense_device_access;
DROP TRIGGER IF EXISTS aquasense_lock_admin_assignment ON public.aquasense_device_access;
DROP TRIGGER IF EXISTS aquasense_device_access_policy_version ON public.aquasense_device_access;

-- Device FKs cascade its readings, alerts, cycles, owners, access, MQTT bindings,
-- and device authorization records.
DELETE FROM public.devices;

-- Restore all protection triggers immediately after the device deletion.
CREATE TRIGGER aquasense_device_identity_no_delete
BEFORE DELETE ON public.devices
FOR EACH ROW EXECUTE FUNCTION public.aquasense_reject_device_identity_change();
CREATE TRIGGER aquasense_prevent_device_owner_change
BEFORE DELETE OR UPDATE ON public.aquasense_device_owners
FOR EACH ROW EXECUTE FUNCTION public.aquasense_prevent_device_owner_change();
CREATE TRIGGER aquasense_prevent_owner_assignment_change
BEFORE DELETE OR UPDATE ON public.aquasense_device_access
FOR EACH ROW WHEN (OLD.role = 'owner')
EXECUTE FUNCTION public.aquasense_prevent_owner_assignment_change();
CREATE TRIGGER aquasense_lock_admin_assignment
BEFORE DELETE ON public.aquasense_device_access
FOR EACH ROW EXECUTE FUNCTION public.aquasense_lock_admin_policy_device();
CREATE TRIGGER aquasense_device_access_policy_version
AFTER INSERT OR DELETE OR UPDATE ON public.aquasense_device_access
FOR EACH ROW EXECUTE FUNCTION public.bump_aquasense_device_policy_version();

-- Delete all app accounts; Auth cascades identities/sessions and public profiles,
-- plus user-linked enrollment/operator/ownership records.
DELETE FROM auth.users;

COMMIT;
