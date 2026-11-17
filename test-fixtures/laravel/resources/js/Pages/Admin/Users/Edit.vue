<script setup>
import LocalizedForm from "../../../Components/LocalizedForm.vue";

const title = t('admin.common.created_by');
</script>

<template>
	<super-edit-form>
		<template #two_factor><v-icon icon="mdi-home"/></template>
		<template #login_activity="{ value }">{{ value }}</template>
	</super-edit-form>
</template>
