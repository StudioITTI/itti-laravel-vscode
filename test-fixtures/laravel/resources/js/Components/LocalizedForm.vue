<template>
	<super-edit-form>
		<template v-for="(_, name) in $slots" #[name]="p"><slot :name="name"/></template>
		<template #locale_switcher>
			<menu-x><template #activator>x</template></menu-x>
		</template>
		<template v-slot:field.type>x</template>
	</super-edit-form>
</template>
