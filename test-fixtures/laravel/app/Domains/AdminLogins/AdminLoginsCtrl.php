<?php

namespace App\Domains\AdminLogins;

use App\Http\Controllers\BaseInertiaCRUDController;

class AdminLoginsCtrl extends BaseInertiaCRUDController {
	public function __construct(AdminLogin $model) {
	}
}
