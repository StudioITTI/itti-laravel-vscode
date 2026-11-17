<?php

return [
	'default_scope' => 'tenant',
	'output' => [
		'tenant' => database_path('permissions/tenant.php'),
		'central' => database_path('permissions/central.php'),
	],
];
